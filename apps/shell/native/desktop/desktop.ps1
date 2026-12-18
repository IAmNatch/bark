# One request per invocation. All input is JSON, including paths and dialog text.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$cmd = [Console]::In.ReadToEnd() | ConvertFrom-Json
function Show-BarkDialog {
    Add-Type -AssemblyName System.Windows.Forms
    [Windows.Forms.Application]::EnableVisualStyles()
    if ($cmd.op -eq 'pickFile') {
        $picker = [Windows.Forms.OpenFileDialog]::new()
        $picker.Title = $cmd.title
        if ($cmd.extensions.Count) {
            $filter = ($cmd.extensions | ForEach-Object { "*.$_" }) -join ';'
            $picker.Filter = "Files ($filter)|$filter"
        }
        if ($picker.ShowDialog() -eq 'OK') { return $picker.FileName }
        return
    }
    if ($cmd.op -eq 'chooseFolder') {
        $picker = [Windows.Forms.FolderBrowserDialog]::new()
        $picker.Description = $cmd.title
        $picker.ShowNewFolderButton = $cmd.create
        if ($picker.ShowDialog() -eq 'OK') { return $picker.SelectedPath }
        return
    }
    $form = [Windows.Forms.Form]::new()
    $form.Text = 'Bark'
    $form.FormBorderStyle = 'FixedDialog'
    $form.StartPosition = 'CenterScreen'
    $form.AutoSize = $true
    $form.AutoSizeMode = 'GrowAndShrink'
    $form.MinimizeBox = $form.MaximizeBox = $false
    $panel = [Windows.Forms.FlowLayoutPanel]::new()
    $panel.AutoSize = $true
    $panel.FlowDirection = 'TopDown'
    $panel.Padding = [Windows.Forms.Padding]::new(16)
    $panel.WrapContents = $false
    $form.Controls.Add($panel)
    $check = [Windows.Forms.CheckBox]::new()
    if ($cmd.op -eq 'choose') {
        $choices = [Windows.Forms.ComboBox]::new()
        $choices.DropDownStyle = 'DropDownList'
        $choices.Width = 380
        $ids = foreach ($section in $cmd.sections) {
            foreach ($item in $section.choices) {
                [void]$choices.Items.Add(($section.title + '  ' + $item.label).Trim())
                $item.id
            }
        }
        if (!$choices.Items.Count) { return }
        $choices.SelectedIndex = 0
        $panel.Controls.Add($choices)
        $buttons = @('Choose','Cancel')
    } else {
        $label = [Windows.Forms.Label]::new()
        $label.AutoSize = $true
        $label.UseMnemonic = $false
        $label.MaximumSize = [Drawing.Size]::new(460,0)
        $label.Text = ($cmd.message + [Environment]::NewLine + $cmd.detail).Trim()
        $panel.Controls.Add($label)
        if ($cmd.checkbox) {
            $check.Text = $cmd.checkbox
            $check.AutoSize = $true
            $panel.Controls.Add($check)
        }
        $buttons = $cmd.buttons
    }
    $row = [Windows.Forms.FlowLayoutPanel]::new()
    $row.AutoSize = $true
    $panel.Controls.Add($row)
    for ($i = 0; $i -lt $buttons.Count; $i++) {
        $button = [Windows.Forms.Button]::new()
        $button.Text = $buttons[$i]
        $button.Tag = $i
        $button.AutoSize = $true
        $button.Add_Click({ $form.Tag = $this.Tag; $form.Close() })
        $row.Controls.Add($button)
        if ($i -eq [int]$cmd.defaultButton) { $form.AcceptButton = $button }
    }
    $form.KeyPreview = $true
    $form.Add_KeyDown({ if ($_.KeyCode -eq 'Escape') { $form.Close() } })
    [void]$form.ShowDialog()
    if ($cmd.op -eq 'choose') {
        if ($null -ne $form.Tag -and $form.Tag -eq 0) { return @($ids)[$choices.SelectedIndex] }
        return
    }
    if ($null -eq $form.Tag) { $form.Tag = [int]$cmd.cancelButton }
    return @{button=$form.Tag; checked=$check.Checked}
}

function Invoke-BarkDesktop {
    $value = $cmd.value
    switch ($cmd.op) {
        'syncProtect' {
            Add-Type -AssemblyName System.Security
            $plain = [Text.Encoding]::UTF8.GetBytes($value)
            return [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($plain, $null, 'CurrentUser'))
        }
        'syncUnlock' {
            Add-Type -AssemblyName System.Security
            $sealed = [Convert]::FromBase64String($value)
            return [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($sealed, $null, 'CurrentUser'))
        }
        'memory' {
            $os = Get-CimInstance Win32_OperatingSystem
            $processes = @{}
            foreach ($proc in Get-Process) { $processes[[string]$proc.Id] = $proc.WorkingSet64 }
            return @{total=1024L*$os.TotalVisibleMemorySize; available=1024L*$os.FreePhysicalMemory; processes=$processes}
        }
        'readClipboard' {
            Add-Type -AssemblyName System.Windows.Forms
            if ([Windows.Forms.Clipboard]::ContainsText()) { return [Windows.Forms.Clipboard]::GetText() }
            return $null
        }
        'trash' {
            Add-Type -AssemblyName Microsoft.VisualBasic
            [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($value, 'OnlyErrorDialogs', 'SendToRecycleBin', 'ThrowException')
            return
        }
        'reveal' {
            $path = (Get-Item -LiteralPath $value).FullName
            Start-Process -FilePath "$env:SystemRoot\explorer.exe" -ArgumentList ('/select,"' + $path + '"')
            return
        }
        'openPath' { Invoke-Item -LiteralPath $value; return }
        'isDefaultBrowser' {
            foreach ($scheme in 'http','https') {
                $path = "HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\$scheme\UserChoice"
                if ((Get-ItemProperty -LiteralPath $path -ErrorAction SilentlyContinue).ProgId -ne 'BarkURL') { return $false }
            }
            return $true
        }
        'makeDefaultBrowser' { Start-Process 'ms-settings:defaultapps'; return }
        'share' { Start-Process ('mailto:?body=' + [Uri]::EscapeDataString($value)); return }
        'downloadFinished' {
            Add-Type -AssemblyName System.Windows.Forms
            $note = [Windows.Forms.NotifyIcon]::new()
            $note.Icon = [Drawing.SystemIcons]::Information
            $note.Visible = $true
            $note.ShowBalloonTip(3000, 'Bark', [IO.Path]::GetFileName($value), 'Info')
            Start-Sleep -Seconds 3
            $note.Dispose()
            return
        }
        default { return Show-BarkDialog }
    }
}
$result = Invoke-BarkDesktop
[Console]::Write((ConvertTo-Json -InputObject $result -Depth 4 -Compress))
