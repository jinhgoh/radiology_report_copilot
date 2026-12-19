# Exercise desktop control wiring and compiled icon resources without opening a report.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$appRoot = Split-Path $PSScriptRoot -Parent
$executable = Join-Path $appRoot 'RadiologyReportCopilot.next.exe'
if (-not (Test-Path -LiteralPath $executable)) {
    $executable = Join-Path $appRoot 'RadiologyReportCopilot.exe'
}
foreach ($dependency in @('Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll')) {
    [void][Reflection.Assembly]::LoadFrom((Join-Path $appRoot $dependency))
}
$assembly = [Reflection.Assembly]::LoadFrom($executable)
[void][Reflection.Assembly]::LoadFrom((Join-Path ([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()) 'Microsoft.VisualBasic.dll'))
$applicationType = $assembly.GetType('RadiologyReportCopilot.SingleInstanceApplication')
$application = [Activator]::CreateInstance($applicationType, $true)
$baseType = $applicationType.BaseType
$flags = [Reflection.BindingFlags]'Instance,NonPublic,Public'
if (-not $baseType.GetProperty('IsSingleInstance', $flags).GetValue($application, $null)) {
    throw 'The desktop host must enforce a single instance.'
}
$activationWindow = [Activator]::CreateInstance($assembly.GetType('RadiologyReportCopilot.ReportWindow'), $true)
try {
    $mainForm = $baseType.GetProperty('MainForm', $flags)
    $mainForm.SetValue($application, $activationWindow, $null)
    $nextInstance = $applicationType.GetMethod('OnStartupNextInstance', $flags)
    $previousState = $activationWindow.GetType().GetField('lastVisibleState', $flags)
    foreach ($state in @([Windows.Forms.FormWindowState]::Normal, [Windows.Forms.FormWindowState]::Maximized)) {
        $activationWindow.WindowState = [Windows.Forms.FormWindowState]::Minimized
        $previousState.SetValue($activationWindow, $state)
        $arguments = New-Object 'System.Collections.ObjectModel.ReadOnlyCollection[string]' (,[string[]]@())
        $event = New-Object Microsoft.VisualBasic.ApplicationServices.StartupNextInstanceEventArgs($arguments, $false)
        [void]$nextInstance.Invoke($application, @([Microsoft.VisualBasic.ApplicationServices.StartupNextInstanceEventArgs]$event))
        if ($activationWindow.WindowState -ne $state -or -not $event.BringToForeground) {
            throw 'A second launch must restore the previous window state and request foreground activation.'
        }
        if (-not [object]::ReferenceEquals($mainForm.GetValue($application, $null), $activationWindow)) {
            throw 'A second launch must reuse the original report window.'
        }
    }
    Write-Output 'PASS: Single-instance host reuses the original window and restores normal/maximized state for activation.'
} finally { $activationWindow.Dispose() }
$window = [Activator]::CreateInstance($assembly.GetType('RadiologyReportCopilot.ReportWindow'), $true)
try {
    if ($window.Controls.Count -ne 1 -or $window.Controls[0] -isnot [Microsoft.Web.WebView2.WinForms.WebView2]) {
        throw 'The desktop window must contain only the browser, with no fixed toolbar.'
    }
    $command = $window.GetType().GetMethod('HandleDesktopCommand', [Reflection.BindingFlags]'Instance,NonPublic')
    $source = 'https://radiology-report-copilot.example/index.html'
    if ($window.TopMost) { throw 'Always on top should start disabled.' }
    $response = $command.Invoke($window, @($source, 'always-on-top:on'))
    if (-not $window.TopMost -or $response -ne 'always-on-top:on') { throw 'Checkbox command must enable TopMost.' }
    $response = $command.Invoke($window, @($source, 'desktop-ready'))
    if ($response -ne 'always-on-top:on') { throw 'Reload must preserve and report the current window state.' }
    $response = $command.Invoke($window, @('https://untrusted.example/', 'always-on-top:off'))
    if (-not $window.TopMost -or $null -ne $response) { throw 'Commands from other pages must be ignored.' }
    $response = $command.Invoke($window, @($source, 'always-on-top:off'))
    if ($window.TopMost -or $response -ne 'always-on-top:off') { throw 'Checkbox command must disable TopMost.' }
    Write-Output 'PASS: Toolbar removed; page commands toggle TopMost, restore state, and reject other origins.'
} finally { $window.Dispose() }

$chartType = $assembly.GetType('RadiologyReportCopilot.ChartWindow')
$editor = New-Object Windows.Forms.Form
$editor.Bounds = New-Object Drawing.Rectangle(100, 100, 1000, 700)
$chart = $chartType.GetConstructor($flags, $null, @([Windows.Forms.Form]), $null).Invoke(@([Windows.Forms.Form]$editor))
try {
    $setChart = $chartType.GetMethod('SetChart', $flags)
    $picture = $chartType.GetField('picture', $flags).GetValue($chart)
    $zoom = $chartType.GetField('zoom', $flags).GetValue($chart)
    $thickness = $chartType.GetField('thickness', $flags).GetValue($chart)
    $processKey = $chartType.GetMethod('ProcessCmdKey', $flags)
    $message = [Activator]::CreateInstance([Windows.Forms.Message])
    $chart.Bounds = New-Object Drawing.Rectangle(40, 80, 580, 460)
    $bounds = $chart.Bounds
    $charts = @{
        'dog:mmvd' = 'mmvd-staging.png'
        'dog:ph' = 'ph-assessment.png'
        'dog:diastolic' = 'diastolic-dog.png'
        'cat:diastolic' = 'diastolic-cat.png'
        'cat:hcm' = 'hcm-stages.png'
    }
    foreach ($key in $charts.Keys) {
        if (-not $setChart.Invoke($chart, @($key))) { throw "Cannot load $key." }
        $original = [Drawing.Image]::FromFile((Join-Path $appRoot ('assets/' + $charts[$key])))
        try {
            if ($picture.Image.Size -ne $original.Size) { throw "Unexpected picture for $key." }
        } finally { $original.Dispose() }
        if ($chart.Bounds -ne $bounds -or $chart.Modal -or $chart.TopMost) { throw 'Charts must preserve position and size without a system-wide overlay.' }
        if ($thickness.Available -ne ($key -eq 'cat:hcm')) { throw "Incorrect HCM controls for $key." }
        $zoom.PerformClick()
        if (-not $zoom.Checked -or $picture.Width -lt $picture.Image.Width) { throw "Zoom failed for $key." }
        $zoom.PerformClick()
        if ($zoom.Checked -or $picture.Dock -ne 'Fill') { throw "Fit failed for $key." }
        if ($key -eq 'cat:hcm') {
            $thickness.PerformClick()
            if (-not $thickness.Checked -or $picture.Image.Width -ne 981) { throw 'HCM image switch failed.' }
        }
    }
    $tabs = @{}
    foreach ($id in 'mmvd', 'ph', 'hcm', 'diastolic') {
        $tabs[$id] = $chartType.GetField($id, $flags).GetValue($chart)
    }
    foreach ($case in @(
        @('dog:mmvd', 'Right', 'ph'),
        @('dog:ph', 'Down', 'diastolic'),
        @('dog:diastolic', 'Right', 'mmvd'),
        @('dog:mmvd', 'Left', 'diastolic'),
        @('dog:diastolic', 'Up', 'ph'),
        @('cat:hcm:thickness', 'Left', 'diastolic'),
        @('cat:diastolic', 'Down', 'hcm')
    )) {
        $start, $key, $expected = $case
        if (-not $setChart.Invoke($chart, @($start))) { throw "Cannot load $start." }
        $arguments = [object[]]@($message, [Windows.Forms.Keys]$key)
        $handled = $processKey.Invoke($chart, $arguments)
        if (-not $handled -or -not $tabs[$expected].Checked -or $chart.Bounds -ne $bounds) {
            throw "Pressing $key from $start must select $expected without moving or resizing the window."
        }
    }
    foreach ($species in 'dog', 'cat') {
        $sequence = if ($species -eq 'dog') { 'mmvd', 'ph', 'diastolic', 'ph', 'mmvd' } else { 'hcm', 'diastolic', 'hcm' }
        [void]$setChart.Invoke($chart, @($species + ':' + $sequence[0]))
        foreach ($id in $sequence) {
            $zoom.PerformClick()
            $tabs[$id].PerformClick()
            foreach ($name in $tabs.Keys) {
                if ($tabs[$name].Available -ne ($name -in $sequence) -or $tabs[$name].Checked -ne ($name -eq $id)) {
                    throw "Incorrect chart tabs for $species $id."
                }
            }
            $original = [Drawing.Image]::FromFile((Join-Path $appRoot ('assets/' + $charts[$species + ':' + $id])))
            try {
                if ($picture.Image.Size -ne $original.Size -or $chart.Bounds -ne $bounds) { throw "Chart switch failed for $species $id." }
            } finally { $original.Dispose() }
            if ($thickness.Available -ne ($id -eq 'hcm')) { throw 'HCM controls do not match the current tab.' }
        }
    }
    if ($setChart.Invoke($chart, @('unknown'))) { throw 'Only known chart IDs should be accepted.' }
    Write-Output 'PASS: Chart tabs switch both ways within each species without moving or resizing the window.'
    Write-Output 'PASS: All six desktop pictures load, zoom, fit, and keep the same window bounds.'
} finally {
    $chart.Dispose()
    $editor.Dispose()
}

$settingsPath = Join-Path $appRoot ('tmp/window-size-' + [Guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory((Split-Path $settingsPath -Parent))
$windowType = $assembly.GetType('RadiologyReportCopilot.ReportWindow')
$constructor = $windowType.GetConstructor([Reflection.BindingFlags]'Instance,NonPublic', $null, @([string]), $null)
$closing = $windowType.GetMethod('OnFormClosing', [Reflection.BindingFlags]'Instance,NonPublic')
try {
    $window = $constructor.Invoke(@([string]$settingsPath))
    try {
        $window.Size = New-Object Drawing.Size(900, 700)
        $expected = $window.Size
        $cancelled = New-Object Windows.Forms.FormClosingEventArgs([Windows.Forms.CloseReason]::UserClosing, $true)
        [void]$closing.Invoke($window, @([Windows.Forms.FormClosingEventArgs]$cancelled))
        if (Test-Path -LiteralPath $settingsPath) { throw 'Cancelled close must not save settings.' }
        $accepted = New-Object Windows.Forms.FormClosingEventArgs([Windows.Forms.CloseReason]::UserClosing, $false)
        [void]$closing.Invoke($window, @([Windows.Forms.FormClosingEventArgs]$accepted))
    } finally { $window.Dispose() }
    $window = $constructor.Invoke(@([string]$settingsPath))
    try {
        $available = [Windows.Forms.Screen]::FromControl($window).WorkingArea
        if ($window.Width -ne [Math]::Min($expected.Width, $available.Width) -or
            $window.Height -ne [Math]::Min($expected.Height, $available.Height)) {
            throw 'Reopening must restore the saved window size.'
        }
    } finally { $window.Dispose() }
    [IO.File]::WriteAllLines($settingsPath, @('99999', '99999', 'True'))
    $window = $constructor.Invoke(@([string]$settingsPath))
    try {
        if ($window.WindowState -ne [Windows.Forms.FormWindowState]::Maximized) { throw 'Maximized mode must restore.' }
        $window.WindowState = [Windows.Forms.FormWindowState]::Normal
        $available = [Windows.Forms.Screen]::FromControl($window).WorkingArea
        if ($window.Width -gt $available.Width -or $window.Height -gt $available.Height) {
            throw 'Saved dimensions must fit the current screen.'
        }
    } finally { $window.Dispose() }
    [IO.File]::WriteAllText($settingsPath, 'invalid settings')
    $window = $constructor.Invoke(@([string]$settingsPath))
    try {
        if ($window.ClientSize.Width -ne 1400 -or $window.ClientSize.Height -ne 900) {
            throw 'Invalid settings must fall back to the default size.'
        }
    } finally { $window.Dispose() }
    Write-Output 'PASS: Window size survives closing, maximized mode restores, oversized settings fit the screen, and invalid settings fall back safely.'
} finally {
    if (Test-Path -LiteralPath $settingsPath) { Remove-Item -LiteralPath $settingsPath }
}

$icon = [System.Drawing.Icon]::ExtractAssociatedIcon($executable)
try {
    if ($null -eq $icon) { throw 'Executable has no icon.' }
    $iconFile = [IO.File]::ReadAllBytes((Join-Path $appRoot 'assets/RadiologyReportCopilot.ico'))
    if ([BitConverter]::ToUInt16($iconFile, 2) -ne 1) { throw 'Invalid ICO type.' }
    if ([BitConverter]::ToUInt16($iconFile, 4) -ne 9) { throw 'Expected nine ICO sizes.' }
    Write-Output 'PASS: Compiled icon resource loads and source ICO contains nine sizes.'
} finally { if ($icon) { $icon.Dispose() } }
