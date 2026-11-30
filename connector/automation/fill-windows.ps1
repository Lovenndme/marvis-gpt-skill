$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
function Result($phase) { [Console]::WriteLine((@{phase=$phase}|ConvertTo-Json -Compress)); exit 0 }
try {
    $payload=[Console]::In.ReadToEnd() | ConvertFrom-Json
    if ($payload.endpoint -cne 'http://127.0.0.1:48932/v1/chat/completions' -or $payload.key -cnotmatch '^mvg-[A-Za-z0-9_-]{43}$' -or [string]::IsNullOrWhiteSpace($payload.model)) { Result 'needs_marvis_ui' }
    Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
    $apps=@(Get-Process -Name Marvis -ErrorAction SilentlyContinue | Where-Object {$_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -match 'Marvis|马维斯'})
    if ($apps.Count -ne 1) { Result 'form_not_open' }
    $root=[Windows.Automation.AutomationElement]::FromHandle($apps[0].MainWindowHandle)
    $all=$root.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
    if ($all.Count -lt 4 -or $all.Count -gt 2500) { Result 'needs_marvis_ui' }
    $fields=@{}; $save=@(); $newForm=$false
    foreach ($item in $all) {
        $c=$item.Current
        if ($c.IsOffscreen) { continue }
        if ($c.Name -eq '上一步') { $newForm=$true }
        if ($c.ControlType -eq [Windows.Automation.ControlType]::Button -and $c.Name -match '^(保存|验证并保存|保存配置)$') { $save+=,$item }
        if ($c.ControlType -ne [Windows.Automation.ControlType]::Edit -or -not $c.IsEnabled) { continue }
        $label=$c.Name+' '+$c.HelpText+' '+$c.AutomationId
        $keyName=$null
        if ($c.IsPassword -or $label -match 'API\s*Key') { $keyName='key' }
        elseif ($label -match 'api\.example\.com/v1/chat/completions|接口地址|请求地址') { $keyName='endpoint' }
        elseif ($label -notmatch '展示|备注|显示' -and $label -match '输入模型参数值|填写模型名称|模型名称|模型\s*ID') { $keyName='model' }
        if ($keyName) { if($fields.ContainsKey($keyName)){Result 'needs_marvis_ui'}; $fields[$keyName]=$item }
    }
    if (-not $newForm -or $save.Count -ne 1 -or $fields.Count -ne 3) { Result 'form_not_open' }
    $patterns=@{}
    foreach ($name in @('endpoint','model','key')) {
        $pattern=$fields[$name].GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
        if ($pattern.Current.IsReadOnly) { Result 'needs_marvis_ui' }
        if ($name -ne 'key' -and $pattern.Current.Value -ne '') { Result 'form_not_empty' }
        $patterns[$name]=$pattern
    }
    $invoke=$save[0].GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern)
    foreach ($name in @('endpoint','model','key')) { $patterns[$name].SetValue([string]$payload.$name) }
    if ($patterns.endpoint.Current.Value -cne $payload.endpoint -or $patterns.model.Current.Value -cne $payload.model -or -not $save[0].Current.IsEnabled) { Result 'needs_marvis_ui' }
    $invoke.Invoke();Result 'saved_requested'
} catch { Result 'needs_marvis_ui' }
