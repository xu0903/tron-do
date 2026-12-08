# uninstall.ps1 — 移除 Tron-Do的捷徑與檔案
$dest = Join-Path $env:LOCALAPPDATA 'TronClassTodo'
$lnkNames = 'Tron-Do.lnk', 'TronClass 作業.lnk'
Write-Host ''
Write-Host '請先到 Chrome 的 chrome://extensions 把「Tron-Do」移除。' -ForegroundColor Yellow
Read-Host '移除後按 Enter 繼續'
foreach ($dir in [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Startup')) {
    foreach ($n in $lnkNames) {
        $p = Join-Path $dir $n
        if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force }
    }
}
if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }
Write-Host '已移除桌面捷徑、開機捷徑和程式檔。' -ForegroundColor Green
