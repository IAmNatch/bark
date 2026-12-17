// One bare JS realm per mod. No module loader, filesystem, network or Node globals.
use rquickjs::{Context, Function, Runtime};
use std::{
    cell::RefCell,
    cmp::Reverse,
    collections::BinaryHeap,
    io::{self, BufRead},
    process,
    rc::Rc,
    sync::mpsc::{self, RecvTimeoutError},
    thread,
    time::{Duration, Instant},
};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let bundle = std::fs::read(std::env::args_os().nth(1).ok_or("missing runtime")?)?;
    let (send, input) = mpsc::sync_channel(1);
    thread::spawn(move || {
        for line in io::stdin().lock().lines().map_while(Result::ok) {
            if send.send(line).is_err() {
                break;
            }
        }
    });
    let initial = input.recv()?;
    let start: serde_json::Value = serde_json::from_str(&initial)?;
    let source = start["source"].as_str().ok_or("missing widget")?;
    // The watchdog also covers infinite promise chains and native builtins.
    let (pulse, alive) = mpsc::sync_channel(1);
    thread::spawn(move || {
        loop {
            match alive.recv_timeout(Duration::from_secs(4)) {
                Ok(()) => (),
                Err(RecvTimeoutError::Disconnected) => return,
                Err(RecvTimeoutError::Timeout) => process::exit(1),
            }
        }
    });
    let runtime = Runtime::new()?;
    runtime.set_memory_limit(96 * 1024 * 1024);
    runtime.set_max_stack_size(1024 * 1024);
    let context = Context::full(&runtime)?;
    context.with(|ctx| -> Result<(), Box<dyn std::error::Error>> {
        let timers = Rc::new(RefCell::new(BinaryHeap::new()));
        let queue = timers.clone();
        let global = ctx.globals();
        global.set(
            "__post",
            Function::new(ctx.clone(), |line: String| {
                if line.len() > 524288 || line.contains(['\n', '\r']) {
                    process::exit(1)
                }
                println!("{line}");
            })?,
        )?;
        global.set(
            "__schedule",
            Function::new(ctx.clone(), move |id: f64, ms: f64| {
                if !id.is_finite() || !ms.is_finite() {
                    return;
                }
                let mut queue = queue.borrow_mut();
                if queue.len() >= 16384 {
                    process::exit(1)
                }
                let due = Instant::now() + Duration::from_millis(ms.clamp(1., 86400000.) as u64);
                queue.push(Reverse((due, id as u64)));
            })?,
        )?;
        ctx.eval::<(), _>(bundle)?;
        let receive: Function = global.get("__receive")?;
        let tick: Function = global.get("__tick")?;
        receive.call::<_, ()>((initial.as_str(),))?;
        ctx.eval::<(), _>(source)?;
        loop {
            ctx.drain_jobs()?;
            pulse.send(())?;
            let next = timers.borrow().peek().copied();
            let mut wait = Duration::from_secs(1);
            if let Some(Reverse((due, id))) = next {
                wait = wait.min(due.saturating_duration_since(Instant::now()));
                if wait.is_zero() {
                    timers.borrow_mut().pop();
                    tick.call::<_, ()>((id as f64,))?;
                    continue;
                }
            }
            match input.recv_timeout(wait) {
                Ok(line) => receive.call::<_, ()>((line,))?,
                Err(RecvTimeoutError::Timeout) => (),
                Err(RecvTimeoutError::Disconnected) => return Ok(()),
            }
        }
    })
}
