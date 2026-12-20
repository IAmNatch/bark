//! Put earlier paint *behind* an AppKit material. A transparent panel in a single
//! canvas otherwise shows earlier Rune content above the native view. Split only at
//! complete painter scopes, so a fading subtree keeps its clip and group opacity.
//! The last range (including the topmost controls) stays on Rune's own drawable.
use crate::Tree;
use objc2::rc::Retained;
use objc2_metal::MTLTextureType;
use rune::compose::Frame;
use rune::render::{EffectHook, EffectPhase, KIND_LAYER, KIND_LAYER_END};
use std::ffi::c_void;
use wgpu::hal::api::Metal;

unsafe extern "C" {
    fn bark_underlay(
        surface: i32,
        key: u64,
        device: *const c_void,
        width: u32,
        height: u32,
        srgb: bool,
    ) -> *mut c_void;
    fn bark_underlay_encoded(surface: i32, buffer: *const c_void);
}

// Each panel's mark covers its descendants. Layer records may themselves be
// unmarked. Always include the enclosing layer's opening record in its range.
pub(crate) fn boundaries(rt: &rune::Runtime<Tree>) -> Vec<(u32, u64)> {
    let panels = rt.state.glass.borrow();
    let mut result = Vec::new();
    if panels.is_empty() || !rt.state.glass_enabled {
        return result;
    }
    let mut depth = 0usize;
    let mut start = 0;
    for (index, (instance, &mark)) in rt.instances.iter().zip(&rt.marks).enumerate() {
        if depth == 0 {
            start = index as u32;
        }
        if instance.params[1] == KIND_LAYER {
            depth += 1;
        } else if instance.params[1] == KIND_LAYER_END {
            depth = depth.saturating_sub(1);
        }
        if mark == 0 || result.iter().any(|&(_, key)| key == u64::from(mark)) {
            continue;
        }
        let Some(panel) = panels.iter().find(|p| p.id == u64::from(mark)) else {
            continue;
        };
        if panel.pose(rt).is_some() {
            result.push((start, panel.id));
        }
    }
    result
}

// The AppKit owner retains the drawable until Rune submits this frame. Import
// its color attachment directly onto Rune's Metal device, with no pixel copy.
fn underlay(f: &Frame<'_, Tree>, key: u64) -> Option<wgpu::TextureView> {
    let (width, height) = f.size;
    if !matches!(
        f.format,
        wgpu::TextureFormat::Bgra8Unorm | wgpu::TextureFormat::Bgra8UnormSrgb
    ) {
        return None;
    }
    let size = wgpu::Extent3d {
        width,
        height,
        depth_or_array_layers: 1,
    };
    // SAFETY: AppKit only borrows the live device for this call and returns a +1
    // MTLTexture from that device, with exactly the requested BGRA format and size.
    let raw = unsafe {
        let device = f.device.as_hal::<Metal>()?;
        let ptr = bark_underlay(
            f.rt.state.surface,
            key,
            Retained::as_ptr(device.raw_device()).cast(),
            width,
            height,
            f.format.is_srgb(),
        );
        Retained::from_raw(ptr.cast())?
    };
    let desc = wgpu::TextureDescriptor {
        label: Some("Rune material underlay"),
        size,
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: f.format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
        view_formats: &[],
    };
    // SAFETY: the retained drawable texture is exclusively a render attachment
    // for this frame, initially cleared by draw_target_range_with below.
    let texture = unsafe {
        let hal = wgpu::hal::metal::Device::texture_from_raw(
            raw,
            f.format,
            MTLTextureType::Type2D,
            1,
            1,
            size.into(),
            None,
        );
        f.device
            .create_texture_from_hal::<Metal>(hal, &desc, wgpu::TextureUses::UNINITIALIZED)
    };
    Some(texture.create_view(&Default::default()))
}

pub(crate) fn draw(f: &mut Frame<'_, Tree>, clear: [f32; 4], hook: &mut EffectHook<'_>) {
    let mut start = 0;
    let [r, g, b, a] = clear.map(f64::from);
    let mut color = wgpu::Color { r, g, b, a };
    f.ui.encode_layers_with(f.encoder, hook);
    let mut effect = |phase: EffectPhase<'_, '_>, site: &rune::render::EffectSite<'_>| {
        if let EffectPhase::Draw(pass) = phase {
            hook(pass, site);
        }
    };
    for (end, key) in boundaries(f.rt) {
        if end <= start {
            continue;
        }
        let Some(view) = underlay(f, key) else {
            continue;
        };
        f.ui.draw_target_range_with(
            f.encoder,
            &view,
            f.format,
            wgpu::LoadOp::Clear(color),
            start..end,
            &mut effect,
        );
        start = end;
        color = wgpu::Color::TRANSPARENT;
    }
    f.ui.draw_target_range_with(
        f.encoder,
        f.target,
        f.format,
        wgpu::LoadOp::Clear(color),
        start..f.rt.instances.len() as u32,
        &mut effect,
    );
    if start != 0 {
        // SAFETY: AppKit retains the buffer only to wait for scheduling after
        // Rune submits it. It never encodes, ends or commits the buffer.
        unsafe {
            f.encoder.as_hal_mut::<Metal, _, _>(|encoder| {
                if let Some(buffer) = encoder.and_then(|e| e.raw_command_buffer()) {
                    bark_underlay_encoded(f.rt.state.surface, std::ptr::from_ref(buffer).cast());
                }
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Runtime};
    use serde_json::json;

    #[test]
    fn glass_splits_at_whole_fading_scopes_and_clips_their_contents() {
        let mut rt = Runtime::new(
            Tree {
                surface: 1,
                glass_enabled: true,
                ..Tree::default()
            },
            crate::view,
            (360., 300.),
            Env::new(false, 1.),
        );
        rt.track_marks = true;
        let patch = |variant: &str| {
            let panel = |id: u64| {
                json!({"id":id,"tag":"div","attrs":{
                "material":"glass","materialVariant":variant,"materialFallback":"#ff0000",
                "width":"100","height":"60","radius":"12","opacity":"0.5",
                "absolute":"1","left":(id*15).to_string(),"top":"25"
            },"children":[id+1]})
            };
            let paint = |id| {
                json!({"id":id,"tag":"div","attrs":{
                "absolute":"1","width":"300","height":"200","fill":"#00ff00"
            },"children":[]})
            };
            serde_json::from_value(json!({"put":[
                {"id":0,"tag":"root","attrs":{},"children":[1,2,4]},
                paint(1),panel(2),paint(3),panel(4),paint(5)
            ],"drop":[]}))
            .unwrap()
        };
        rt.update(|tree, _| tree.apply(patch("regular")));
        rt.frame(0.);
        let cuts = boundaries(&rt);
        assert_eq!(cuts.iter().map(|&(_, key)| key).collect::<Vec<_>>(), [2, 4]);
        assert!(cuts[0].0 > 0 && cuts[0].0 < cuts[1].0);
        for (start, key) in cuts {
            let before = &rt.instances[..start as usize];
            let count = |kind| before.iter().filter(|i| i.params[1] == kind).count();
            assert_eq!(count(KIND_LAYER), count(KIND_LAYER_END));
            // The group clip is on the layer composite. Its child deliberately
            // extends beyond the panel and must still be inside the scope.
            let layer = &rt.instances[start as usize];
            let ([x, y, w, h], alpha) = rt.presented(&key.to_string()).unwrap();
            assert_eq!(layer.params[1], KIND_LAYER);
            assert_eq!(layer.clip, [x, y, x + w, y + h]);
            assert_ne!(layer.fade[3], 0, "missing rounded clip");
            assert_eq!((layer.fill[3], alpha), (0.5, 0.5));
            let child = &rt.instances[start as usize + 1];
            assert_eq!(child.fill[1], 1.);
            assert!(child.rect[2] > w && child.rect[3] > h);
            assert_eq!(rt.instances[start as usize + 2].params[1], KIND_LAYER_END);
        }
        // Unsupported variants use the declared fallback even on a glass-capable Mac.
        rt.update(|tree, tx| {
            tree.apply(patch("unsupported"));
            tx.instant();
        });
        rt.frame(0.01);
        assert!(boundaries(&rt).is_empty());
        assert_eq!(
            rt.instances
                .iter()
                .filter(|i| i.fill[0] > 0. && i.fill[1] == 0.)
                .count(),
            2
        );
    }
}
