# Starts Murmelbahn for local development on Windows: the Rust API on
# http://127.0.0.1:8080 and the SvelteKit dev server on http://localhost:5173,
# each in its own window. Close the windows to stop them.
#
# Needs a local PostgreSQL with a "murmelbahn" database and the superuser
# password in .envrc (git ignores it) as PGPASSWORD_SUPERUSER=...
#
#   powershell -ExecutionPolicy Bypass -File dev.ps1

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot

$envrc = Join-Path $root '.envrc'
if (-not (Test-Path $envrc)) { throw "Missing $envrc with PGPASSWORD_SUPERUSER=..." }
$password = (Get-Content $envrc | Where-Object { $_ -like 'PGPASSWORD_SUPERUSER=*' }) -replace '^PGPASSWORD_SUPERUSER=', ''
if (-not $password) { throw "No PGPASSWORD_SUPERUSER line in $envrc" }

$cargo = Join-Path $env:USERPROFILE '.cargo\bin\cargo.exe'
if (-not (Test-Path $cargo)) { $cargo = 'cargo' }

# The API reads these from the environment; the dev server's child inherits them too.
$env:DATABASE_URL = "postgres://postgres:$password@localhost:5432/murmelbahn"
$env:SETS_DIRECTORY = Join-Path $root 'data\sets'
$env:BIND_ADDRESS = '127.0.0.1:8080'
$env:RUST_LOG = 'murmelbahn_web=info,murmelbahn_lib=info,warn'
$env:INTERNAL_API = 'http://127.0.0.1:8080'

Start-Process powershell -WorkingDirectory $root -ArgumentList '-NoExit', '-Command', "& '$cargo' run -p murmelbahn-web"
Start-Process powershell -WorkingDirectory (Join-Path $root 'frontend') -ArgumentList '-NoExit', '-Command', 'npm run dev'

Write-Host 'Starting. The API compiles first, which can take a minute.'
Write-Host 'Then open http://localhost:5173'
