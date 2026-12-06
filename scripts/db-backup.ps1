# Backs up one LRMS database with pg_dump (custom format) into backups\, then deletes backups of
# that database older than -KeepDays. Usage:
#   powershell -File scripts/db-backup.ps1 [-Database lrms_dev] [-OutDir backups] [-KeepDays 30]
param(
  [string]$Database = 'lrms_dev',
  [string]$OutDir = (Join-Path $PSScriptRoot '..\backups'),
  [string]$Container = 'lrms-postgres-dev',
  [string]$User = 'postgres',
  [int]$KeepDays = 30
)
$ErrorActionPreference = 'Stop'

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$file = Join-Path (Resolve-Path $OutDir) "$Database-$stamp.dump"
$inContainer = "/tmp/$Database-$stamp.dump"

# Dump inside the container and copy the file out: piping binary output through PowerShell
# would change its bytes.
docker exec $Container pg_dump -U $User -d $Database -Fc --no-owner -f $inContainer
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed for $Database" }
docker cp "${Container}:$inContainer" $file
if ($LASTEXITCODE -ne 0) { throw 'Could not copy the backup out of the container' }
docker exec $Container rm -f $inContainer | Out-Null

# A dump that pg_restore cannot list is not a backup.
docker cp $file "${Container}:$inContainer"
docker exec $Container pg_restore --list $inContainer | Out-Null
$listed = $LASTEXITCODE
docker exec $Container rm -f $inContainer | Out-Null
if ($listed -ne 0) { throw "Backup $file is not readable by pg_restore" }

$size = [math]::Round((Get-Item $file).Length / 1KB)
Write-Host "Backup written: $file ($size KB)"

Get-ChildItem $OutDir -Filter "$Database-*.dump" |
  Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$KeepDays) } |
  ForEach-Object { Remove-Item $_.FullName; Write-Host "Removed old backup: $($_.Name)" }
