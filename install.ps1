# install.ps1 — 安裝 Tron-Do（由 install.bat 呼叫，不需要系統管理員）
$ErrorActionPreference = 'Stop'
$src = Split-Path -Parent $MyInvocation.MyCommand.Path
$dest = Join-Path $env:LOCALAPPDATA 'TronClassTodo'
$extDest = Join-Path $dest 'extension'
$extId = 'pnjpbfgmgpcpigoenojgapbggdjhnnkb'
$appUrl = "chrome-extension://$extId/dashboard.html"
$lnkName = 'Tron-Do.lnk'
$oldLnk = 'TronClass 作業.lnk'

Write-Host ''
Write-Host '=== Tron-Do 安裝 ===' -ForegroundColor Cyan
Write-Host ''

# 1. 把擴充功能放到固定位置（之後刪掉下載的 zip 也不影響）
New-Item -ItemType Directory -Force -Path $extDest | Out-Null
Copy-Item -Path (Join-Path $src 'extension\*') -Destination $extDest -Recurse -Force
Write-Host "擴充功能已放到：$extDest"

# 2. 找 Chrome
$chrome = $null
foreach ($k in 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe',
               'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe',
               'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe') {
    try {
        $v = (Get-ItemProperty -LiteralPath $k -ErrorAction Stop).'(default)'
        if ($v -and (Test-Path -LiteralPath $v)) { $chrome = $v; break }
    } catch { }
}
if (-not $chrome) {
    foreach ($p in "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
                   "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
                   "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") {
        if ($p -and (Test-Path -LiteralPath $p)) { $chrome = $p; break }
    }
}
if (-not $chrome) { throw '找不到 Google Chrome，請先安裝 Chrome。' }

# 3. 在 Chrome 載入擴充功能（偵測裝在哪個 Chrome 設定檔）
$userData = Join-Path $env:LOCALAPPDATA 'Google\Chrome\User Data'
function Find-ChromeProfile {
    if (-not (Test-Path -LiteralPath $userData)) { return $null }
    foreach ($d in Get-ChildItem -LiteralPath $userData -Directory) {
        foreach ($f in 'Secure Preferences', 'Preferences') {
            $pf = Join-Path $d.FullName $f
            if ((Test-Path -LiteralPath $pf) -and (Select-String -LiteralPath $pf -SimpleMatch -Pattern $extId -Quiet)) { return $d.Name }
        }
    }
    return $null
}

$chromeProfile = Find-ChromeProfile
if (-not $chromeProfile) {
    Set-Clipboard -Value $extDest
    Write-Host ''
    Write-Host '請在 Chrome 做這幾步（資料夾路徑已經複製到剪貼簿）：' -ForegroundColor Yellow
    Write-Host '  1. 網址列輸入 chrome://extensions 並按 Enter'
    Write-Host '  2. 打開右上角的「開發人員模式」'
    Write-Host '  3. 按「載入未封裝項目」，在上方路徑欄按 Ctrl+V 貼上後按 Enter，再按「選擇資料夾」'
    Write-Host "     $extDest"
    Write-Host ''
    Read-Host '載入完成後回到這裡按 Enter'
    Start-Sleep -Seconds 2
    $chromeProfile = Find-ChromeProfile
}
if ($chromeProfile) {
    Write-Host "已在 Chrome 設定檔「$chromeProfile」找到擴充功能。" -ForegroundColor Green
} else {
    Write-Host '還沒偵測到擴充功能（Chrome 可能還沒存檔）。捷徑照樣建立，會用最後使用的 Chrome 設定檔開啟。' -ForegroundColor Yellow
}

# 4. 桌面捷徑：用獨立小視窗打開作業清單
$lnkArgs = "--app=$appUrl"
if ($chromeProfile) { $lnkArgs = "--profile-directory=`"$chromeProfile`" $lnkArgs" }
$icon = Join-Path $extDest 'icons\app.ico'
$shell = New-Object -ComObject WScript.Shell
function New-Lnk([string]$path) {
    $s = $shell.CreateShortcut($path)
    $s.TargetPath = $chrome
    $s.Arguments = $lnkArgs
    $s.IconLocation = "$icon,0"
    $s.Description = 'Tron-Do：TronClass 作業清單'
    $s.WorkingDirectory = Split-Path -Parent $chrome
    $s.Save()
}
$desktop = [Environment]::GetFolderPath('Desktop')
# 舊版捷徑名稱換掉
foreach ($dir in $desktop, [Environment]::GetFolderPath('Startup')) {
    $o = Join-Path $dir $oldLnk
    if (Test-Path -LiteralPath $o) { Remove-Item -LiteralPath $o -Force }
}
New-Lnk (Join-Path $desktop $lnkName)
Write-Host '已在桌面建立「Tron-Do」捷徑。' -ForegroundColor Green

$startLnk = Join-Path ([Environment]::GetFolderPath('Startup')) $lnkName
$ans = Read-Host '登入 Windows 時要自動打開作業清單視窗嗎？(y/N)'
if ($ans -match '^[yY]') {
    New-Lnk $startLnk
    Write-Host '已設定開機自動打開。' -ForegroundColor Green
} elseif (Test-Path -LiteralPath $startLnk) {
    Remove-Item -LiteralPath $startLnk -Force
}

Write-Host ''
Write-Host '完成！雙擊桌面的「Tron-Do」就能看到所有課程的待辦。' -ForegroundColor Cyan
Write-Host '如果顯示「登入過期」，按「前往登入」登入 TronClass 一次即可。'
Write-Host ''
$open = Read-Host '現在打開作業清單嗎？(Y/n)'
if ($open -notmatch '^[nN]') { Start-Process -FilePath $chrome -ArgumentList $lnkArgs }
