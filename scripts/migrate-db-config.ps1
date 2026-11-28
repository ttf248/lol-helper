# Run once from a checkout that contains the last version with a built-in database URL.
$ErrorActionPreference = 'Stop'
$directory = Join-Path $env:APPDATA 'local-test-lab'
$destination = Join-Path $directory 'db.json'
if ($env:FRANK_DATABASE_URL -or (Test-Path -LiteralPath $destination)) {
    Write-Output 'Existing PostgreSQL configuration retained.'
    return
}
$source = git -C $PSScriptRoot show '38d912b:src-tauri/src/database.rs' | Out-String
if ($LASTEXITCODE -ne 0 -or $source -notmatch 'pub const DATABASE_URL:\s*&str\s*=\s*"([^"]+)"') {
    throw 'Previous configuration unavailable. Set FRANK_DATABASE_URL or configure db.json manually.'
}
$config = @{databaseUrl = $Matches[1]} | ConvertTo-Json
[IO.Directory]::CreateDirectory($directory) | Out-Null
$temp = Join-Path $directory ([Guid]::NewGuid().ToString() + '.tmp')
try {
    [IO.File]::WriteAllText($temp, $config, [Text.UTF8Encoding]::new($false))
    [IO.File]::Move($temp, $destination)
} finally {
    if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
}
Write-Output 'Migrated the previous PostgreSQL configuration to the current user profile.'
