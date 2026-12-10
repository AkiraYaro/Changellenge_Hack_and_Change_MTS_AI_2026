# Writes LLM_API_KEY (DeepInfra) to local .env and to /srv/energytool/.env on ccv-relay.
# The value is entered hidden and never printed. ASCII only: Windows PowerShell 5.1 reads UTF-8 without BOM as ANSI.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$secure = Read-Host 'LLM_API_KEY (DeepInfra)' -AsSecureString
$key = [System.Net.NetworkCredential]::new('', $secure).Password
if (-not $key) { throw 'empty key' }

$lines = @()
if (Test-Path .env) { $lines = @(Get-Content .env | Where-Object { $_ -notmatch '^LLM_API_KEY=' }) }
$lines += "LLM_API_KEY=$key"
[System.IO.File]::WriteAllText("$PWD\.env", (($lines -join "`n") + "`n"))

$remote = 'cd /srv/energytool && touch .env && { grep -v "^LLM_API_KEY=" .env; cat; } > .env.new && mv .env.new .env && chmod 600 .env'
"LLM_API_KEY=$key" | ssh ccv-relay $remote
if ($LASTEXITCODE -ne 0) { throw 'ssh failed' }
$key = $null
Write-Host 'done'
