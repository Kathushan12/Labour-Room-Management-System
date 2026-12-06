# Restores a pg_dump backup into an EMPTY database (created if missing) and, with -CompareWith,
# checks that every table has the same row count as that database. Refuses a database that
# already has tables, so it cannot overwrite live data. Usage:
#   powershell -File scripts/db-restore.ps1 -File backups\lrms_dev-20261206-120000.dump `
#     -Database lrms_restore_check [-CompareWith lrms_dev] [-DropAfter]
param(
  [Parameter(Mandatory = $true)][string]$File,
  [Parameter(Mandatory = $true)][string]$Database,
  [string]$CompareWith,
  [switch]$DropAfter,
  [string]$Container = 'lrms-postgres-dev',
  [string]$User = 'postgres'
)
$ErrorActionPreference = 'Stop'

if ($Database -notmatch '^[a-z_][a-z0-9_]*$') { throw 'Database name: lowercase letters, digits and _ only' }
if (-not (Test-Path $File)) { throw "Backup file not found: $File" }

function Invoke-Sql([string]$Db, [string]$Sql) {
  $out = docker exec $Container psql -U $User -d $Db -v ON_ERROR_STOP=1 -tA -c $Sql
  if ($LASTEXITCODE -ne 0) { throw "psql failed on $Db" }
  return $out
}

$exists = Invoke-Sql 'postgres' "SELECT 1 FROM pg_database WHERE datname = '$Database'"
if ($exists -eq '1') {
  $tables = Invoke-Sql $Database "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'"
  if ([int]$tables -gt 0) { throw "$Database already has tables; restore only into an empty database" }
} else {
  Invoke-Sql 'postgres' "CREATE DATABASE `"$Database`"" | Out-Null
}

$inContainer = "/tmp/restore-$Database.dump"
docker cp (Resolve-Path $File) "${Container}:$inContainer"
if ($LASTEXITCODE -ne 0) { throw 'Could not copy the backup into the container' }
docker exec $Container pg_restore -U $User -d $Database --no-owner --exit-on-error $inContainer
$restored = $LASTEXITCODE
docker exec $Container rm -f $inContainer | Out-Null
if ($restored -ne 0) { throw "pg_restore failed into $Database" }
Write-Host "Restored $File into $Database"

$failed = $false
if ($CompareWith) {
  # Builds one "SELECT name, count(*)" per public table, then runs it in both databases.
  $countSql = Invoke-Sql $CompareWith @"
SELECT string_agg(format('SELECT %L, count(*) FROM public.%I', table_name, table_name), ' UNION ALL ' ORDER BY table_name)
FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
"@
  $source = @{}
  foreach ($line in (Invoke-Sql $CompareWith $countSql)) { $p = $line -split '\|'; $source[$p[0]] = [long]$p[1] }
  $copy = @{}
  foreach ($line in (Invoke-Sql $Database $countSql)) { $p = $line -split '\|'; $copy[$p[0]] = [long]$p[1] }

  $rows = foreach ($table in ($source.Keys | Sort-Object)) {
    [pscustomobject]@{
      Table    = $table
      Source   = $source[$table]
      Restored = $copy[$table]
      Match    = if ($source[$table] -eq $copy[$table]) { 'yes' } else { 'NO' }
    }
  }
  $rows | Format-Table -AutoSize | Out-String | Write-Host
  $mismatch = @($rows | Where-Object { $_.Match -eq 'NO' })
  $total = ($rows | Measure-Object -Property Source -Sum).Sum
  if ($mismatch.Count -gt 0) {
    Write-Host "Row counts differ in $($mismatch.Count) table(s)."
    $failed = $true
  } else {
    Write-Host "Row counts match in all $($rows.Count) tables ($total rows)."
  }
}

if ($DropAfter) {
  Invoke-Sql 'postgres' "DROP DATABASE `"$Database`"" | Out-Null
  Write-Host "Dropped $Database"
}
if ($failed) { exit 1 }
