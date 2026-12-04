<#
.SYNOPSIS
Refresh local GTX table data from a reachable production SQL Server.

.DESCRIPTION
Run with Windows PowerShell 5.1. The source connection reads production data.
The script stages the rows, verifies a local copy-only backup, and applies one
local transaction. Local-only tables are retained. Source tables must have
matching column definitions on the local database.
Use AllowLiveReads if you accept reads from different points in time when
source snapshot isolation is unavailable.

.EXAMPLE
.\Scripts\Sql\Sync-GtxLocalDatabase.ps1 -ProductionServer $server -ProductionCredential (Get-Credential) -WhatIf
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)]
    [string]$ProductionServer,

    [PSCredential]$ProductionCredential,

    [string]$ProductionDatabase = 'GTX',

    [string]$LocalServer = 'localhost\MSSQLSERVER01',

    [string]$LocalDatabase = 'GTX',

    [switch]$AllowLiveReads
)

Set-StrictMode -Version 3
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Data

$localHostPattern = '^(?:lpc:)?(?:\.|localhost|127\.0\.0\.1|' + [regex]::Escape($env:COMPUTERNAME) + ')(?:\\[\w.$-]+)?$|^\(localdb\)\\[\w.$-]+$'
if ($LocalServer -notmatch $localHostPattern) {
    throw 'LocalServer must identify a SQL Server instance on this computer.'
}

function Quote-SqlName([string]$Name) {
    '[' + $Name.Replace(']', ']]') + ']'
}

function New-SyncConnection([string]$Server, [string]$Database, [PSCredential]$Credential, [bool]$ReadOnly) {
    $onThisMachine = $Server -match $localHostPattern
    if ($onThisMachine -and $Server -notmatch '^\(localdb\)\\') {
        $Server = $Server -replace '^(?:lpc:)?[^\\]+', 'lpc:.'
    }
    $builder = [System.Data.SqlClient.SqlConnectionStringBuilder]::new()
    $builder.set_DataSource($Server)
    $builder.set_InitialCatalog($Database)
    $builder.set_IntegratedSecurity($null -eq $Credential)
    $builder.set_Encrypt($Server -notmatch '^\(localdb\)\\')
    $builder.set_TrustServerCertificate($onThisMachine)
    $builder.set_Pooling($false)
    $builder.set_ConnectTimeout(10)
    $builder.set_ApplicationName('GTX local database sync')
    if ($ReadOnly) { $builder.set_ApplicationIntent([System.Data.SqlClient.ApplicationIntent]::ReadOnly) }

    if ($null -eq $Credential) {
        return [System.Data.SqlClient.SqlConnection]::new($builder.ConnectionString)
    }

    $password = $Credential.Password.Copy()
    $password.MakeReadOnly()
    $sqlCredential = [System.Data.SqlClient.SqlCredential]::new($Credential.UserName, $password)
    return [System.Data.SqlClient.SqlConnection]::new($builder.ConnectionString, $sqlCredential)
}

function Invoke-SyncSql {
    param(
        [System.Data.SqlClient.SqlConnection]$Connection,
        [string]$Sql,
        [System.Data.SqlClient.SqlTransaction]$Transaction,
        [ValidateSet('None', 'Scalar', 'Rows')]
        [string]$Result = 'None'
    )

    $command = $Connection.CreateCommand()
    try {
        $command.CommandText = $Sql
        $command.CommandTimeout = 180
        $command.Transaction = $Transaction
        switch ($Result) {
            'Scalar' { return $command.ExecuteScalar() }
            'Rows' {
                $reader = $command.ExecuteReader()
                try {
                    $rows = [System.Data.DataTable]::new()
                    $rows.Load($reader)
                    return ,$rows
                }
                finally { $reader.Dispose() }
            }
            default { [void]$command.ExecuteNonQuery() }
        }
    }
    finally { $command.Dispose() }
}

function Copy-TableToStage($Table, $Source, $SourceTransaction, $Destination) {
    Invoke-SyncSql $Destination "SELECT TOP (0) $($Table.ColumnList) INTO $($Table.Stage) FROM $($Table.Name);"

    $command = $Source.CreateCommand()
    $options = [System.Data.SqlClient.SqlBulkCopyOptions]::KeepIdentity -bor [System.Data.SqlClient.SqlBulkCopyOptions]::KeepNulls
    $bulk = [System.Data.SqlClient.SqlBulkCopy]::new($Destination, $options, $null)
    try {
        $command.Transaction = $SourceTransaction
        $command.CommandText = "SELECT $($Table.ColumnList) FROM $($Table.Name);"
        $command.CommandTimeout = 180
        $bulk.DestinationTableName = $Table.Stage
        $bulk.BulkCopyTimeout = 180
        $bulk.EnableStreaming = $true
        foreach ($column in $Table.Columns) {
            [void]$bulk.ColumnMappings.Add([string]$column.ColumnName, [string]$column.ColumnName)
        }

        $reader = $command.ExecuteReader([System.Data.CommandBehavior]::SequentialAccess)
        try { $bulk.WriteToServer($reader) }
        finally { $reader.Dispose() }

        $expected = Invoke-SyncSql $Source "SELECT COUNT_BIG(*) FROM $($Table.Name);" -Transaction $SourceTransaction -Result Scalar
        $actual = Invoke-SyncSql $Destination "SELECT COUNT_BIG(*) FROM $($Table.Stage);" -Result Scalar
        if ($expected -ne $actual) {
            throw "The staged row count did not match the source for $($Table.Name). Run the refresh again."
        }
        Write-Host "$($Table.Name) staged $actual rows."
    }
    finally {
        $bulk.Close()
        $command.Dispose()
    }
}

$tableSchemaSql = @'
SELECT QUOTENAME(s.name) + N'.' + QUOTENAME(t.name) AS TableName,
       c.name AS ColumnName, c.is_identity AS IsIdentity,
       CONVERT(bit, CASE WHEN c.is_computed = 0 AND c.system_type_id <> 189 THEN 1 ELSE 0 END) AS IsWritable,
       CONVERT(bit, CASE WHEN t.temporal_type <> 0 OR t.is_memory_optimized = 1 OR t.is_filetable = 1
                         OR c.is_filestream = 1 OR c.encryption_type IS NOT NULL
                         OR c.is_hidden = 1 OR c.generated_always_type <> 0
                         OR EXISTS (
                             SELECT 1 FROM sys.security_predicates p
                             JOIN sys.security_policies policy ON policy.object_id = p.object_id
                             WHERE p.target_object_id = t.object_id AND policy.is_enabled = 1
                         ) THEN 1 ELSE 0 END) AS NeedsSeparateSync,
       CONCAT(QUOTENAME(c.name), N':', QUOTENAME(SCHEMA_NAME(y.schema_id)), N'.', QUOTENAME(y.name),
              N':', c.max_length, N':', c.precision, N':', c.scale, N':', c.collation_name,
              N':', c.is_nullable, N':', c.is_identity, N':', c.is_computed) AS ColumnShape
FROM sys.tables t
JOIN sys.schemas s ON s.schema_id = t.schema_id
JOIN sys.columns c ON c.object_id = t.object_id
JOIN sys.types y ON y.user_type_id = c.user_type_id
WHERE t.is_ms_shipped = 0
ORDER BY s.name, t.name, c.column_id;
'@

function Get-TableMetadata($Connection) {
    $tables = [System.Collections.Generic.Dictionary[string,object]]::new([StringComparer]::Ordinal)
    foreach ($group in ((Invoke-SyncSql $Connection $tableSchemaSql -Result Rows).Rows | Group-Object TableName -CaseSensitive)) {
        $tables.Add($group.Name, $group.Group)
    }
    return ,$tables
}

$foreignKeySql = @'
SELECT QUOTENAME(OBJECT_SCHEMA_NAME(parent_object_id)) + N'.' + QUOTENAME(OBJECT_NAME(parent_object_id)) AS ChildTable,
       QUOTENAME(OBJECT_SCHEMA_NAME(referenced_object_id)) + N'.' + QUOTENAME(OBJECT_NAME(referenced_object_id)) AS ParentTable
FROM sys.foreign_keys
WHERE is_disabled = 0 AND parent_object_id <> referenced_object_id;
'@

$triggerSql = @'
SELECT DISTINCT QUOTENAME(OBJECT_SCHEMA_NAME(parent_id)) + N'.' + QUOTENAME(OBJECT_NAME(parent_id)) AS TableName
FROM sys.triggers
WHERE parent_class = 1 AND is_disabled = 0 AND is_ms_shipped = 0;
'@

$source = $null
$destination = $null
$sourceTransaction = $null
$destinationTransaction = $null
$step = 'connecting to SQL Server'
try {
    $source = New-SyncConnection $ProductionServer $ProductionDatabase $ProductionCredential $true
    $destination = New-SyncConnection $LocalServer $LocalDatabase $null $false
    $source.Open()
    $destination.Open()

    $identitySql = "SELECT CONVERT(sysname, SERVERPROPERTY('MachineName')) AS Machine, @@SERVERNAME AS InstanceName, DB_NAME() AS DatabaseName;"
    $sourceIdentity = (Invoke-SyncSql $source $identitySql -Result Rows).Rows[0]
    $localIdentity = (Invoke-SyncSql $destination $identitySql -Result Rows).Rows[0]
    if ($localIdentity.Machine -ine $env:COMPUTERNAME -or $localIdentity.DatabaseName -ine $LocalDatabase) {
        throw 'The destination did not resolve to the requested local database.'
    }
    if ($sourceIdentity.DatabaseName -ine $ProductionDatabase -or
        ($sourceIdentity.InstanceName -ieq $localIdentity.InstanceName -and $sourceIdentity.DatabaseName -ieq $localIdentity.DatabaseName)) {
        throw 'The source did not resolve to a separate database.'
    }

    $step = 'checking table compatibility'
    $sourceTables = Get-TableMetadata $source
    $localTables = Get-TableMetadata $destination
    if ($sourceTables.Count -eq 0) { throw 'The source connection returned no user tables.' }

    $pending = [System.Collections.Generic.List[string]]::new()
    foreach ($name in ($sourceTables.Keys | Sort-Object)) {
        if (!$localTables.ContainsKey($name)) { throw "Local schema is missing $name. Apply its migration before syncing." }

        $sourceColumns = $sourceTables[$name]
        $localColumns = $localTables[$name]
        if (Compare-Object @($sourceColumns.ColumnShape) @($localColumns.ColumnShape) -CaseSensitive) {
            throw "The source and local column definitions differ for $name."
        }
        if (($sourceColumns + $localColumns) | Where-Object NeedsSeparateSync) {
            throw "$name uses SQL Server features that require a separate data migration."
        }
        $pending.Add($name)
    }

    $localOnly = @($localTables.Keys | Where-Object { !$sourceTables.ContainsKey($_) } | Sort-Object)
    if ($localOnly.Count -gt 0) { Write-Host "Local-only tables retained: $($localOnly -join ', ')." }

    $foreignKeys = (Invoke-SyncSql $destination $foreignKeySql -Result Rows).Rows
    foreach ($foreignKey in $foreignKeys) {
        if ($sourceTables.ContainsKey($foreignKey.ParentTable) -and !$sourceTables.ContainsKey($foreignKey.ChildTable)) {
            throw "Local-only $($foreignKey.ChildTable) references $($foreignKey.ParentTable). Refreshing it could affect local-only data."
        }
    }
    foreach ($trigger in (Invoke-SyncSql $destination $triggerSql -Result Rows).Rows) {
        if ($sourceTables.ContainsKey($trigger.TableName)) {
            throw "Local $($trigger.TableName) has an enabled DML trigger. Review its effects before refreshing that table."
        }
    }

    $tables = [System.Collections.Generic.List[object]]::new()
    while ($pending.Count -gt 0) {
        $blocked = @($foreignKeys | Where-Object { $pending.Contains($_.ParentTable) } | ForEach-Object { $_.ChildTable })
        $name = $pending | Where-Object { $blocked -cnotcontains $_ } | Select-Object -First 1
        if (!$name) { throw 'The local foreign keys form a cycle across tables in the refresh.' }

        $columns = @($sourceTables[$name] | Where-Object IsWritable)
        if ($columns.Count -eq 0) { throw "$name has no writable columns." }
        $tables.Add([pscustomobject]@{
            Name = $name
            Stage = '#GtxSync' + $tables.Count
            Columns = $columns
            ColumnList = ($columns | ForEach-Object { Quote-SqlName $_.ColumnName }) -join ', '
            HasIdentity = @($columns | Where-Object IsIdentity).Count -gt 0
        })
        [void]$pending.Remove($name)
    }

    $snapshotState = Invoke-SyncSql $source 'SELECT snapshot_isolation_state FROM sys.databases WHERE database_id = DB_ID();' -Result Scalar
    if ($snapshotState -ne 1 -and !$AllowLiveReads) {
        throw 'PROD snapshot isolation is unavailable. Use -AllowLiveReads to explicitly accept reads from different points in time.'
    }

    if (!$PSCmdlet.ShouldProcess("$($localIdentity.InstanceName)/$LocalDatabase",
            "Back up and replace rows in $($tables.Count) tables from $($sourceIdentity.InstanceName)/$ProductionDatabase")) {
        return
    }

    $step = 'staging source data'
    Invoke-SyncSql $destination @'
DECLARE @lockResult int;
EXEC @lockResult = sys.sp_getapplock @Resource=N'GTX local database sync', @LockMode=N'Exclusive', @LockOwner=N'Session', @LockTimeout=0;
IF @lockResult < 0 THROW 51001, 'A refresh is already running for this local database.', 1;
'@
    Invoke-SyncSql $source 'SET DEADLOCK_PRIORITY LOW; SET LOCK_TIMEOUT 10000;'
    $isolation = [System.Data.IsolationLevel]::ReadCommitted
    if ($snapshotState -eq 1) {
        $isolation = [System.Data.IsolationLevel]::Snapshot
    } else {
        Write-Warning 'Source snapshot isolation is off. Reads use committed data, and production activity can change the data between table reads.'
    }
    $sourceTransaction = $source.BeginTransaction($isolation)
    foreach ($table in $tables) {
        $step = "staging $($table.Name)"
        Copy-TableToStage $table $source $sourceTransaction $destination
    }
    $sourceTransaction.Commit()
    $sourceTransaction.Dispose()
    $sourceTransaction = $null
    $source.Close()

    $step = 'backing up the local database'
    $backupTag = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
    $quotedLocalName = Quote-SqlName $LocalDatabase
    $backupPath = Invoke-SyncSql $destination @"
DECLARE @directory nvarchar(4000) = COALESCE(
    NULLIF(CONVERT(nvarchar(4000), SERVERPROPERTY('InstanceDefaultBackupPath')), N''),
    CONVERT(nvarchar(4000), SERVERPROPERTY('InstanceDefaultDataPath')));
IF NULLIF(@directory, N'') IS NULL THROW 51002, 'The local SQL Server default backup directory is unavailable.', 1;
DECLARE @separator nvarchar(1) = CASE WHEN RIGHT(@directory, 1) IN (N'\', N'/') THEN N'' ELSE N'\' END;
DECLARE @backup nvarchar(4000) = @directory + @separator + N'GTX-before-sync-$backupTag.bak';
BACKUP DATABASE $quotedLocalName TO DISK = @backup WITH COPY_ONLY, CHECKSUM, STOP_ON_ERROR;
RESTORE VERIFYONLY FROM DISK = @backup WITH CHECKSUM;
SELECT @backup;
"@ -Result Scalar
    Write-Host "Verified local rollback backup: $backupPath"

    $step = 'updating the local database'
    Invoke-SyncSql $destination 'SET XACT_ABORT ON; SET DEADLOCK_PRIORITY LOW; SET LOCK_TIMEOUT 10000;'
    $destinationTransaction = $destination.BeginTransaction()
    for ($index = $tables.Count - 1; $index -ge 0; $index--) {
        $table = $tables[$index]
        $step = "clearing local $($table.Name)"
        Invoke-SyncSql $destination "DELETE FROM $($table.Name) WITH (TABLOCKX);" -Transaction $destinationTransaction
    }
    foreach ($table in $tables) {
        $step = "updating local $($table.Name)"
        $sql = "INSERT INTO $($table.Name) ($($table.ColumnList)) SELECT $($table.ColumnList) FROM $($table.Stage);"
        if ($table.HasIdentity) {
            $sql = "SET IDENTITY_INSERT $($table.Name) ON; $sql SET IDENTITY_INSERT $($table.Name) OFF;"
        }
        Invoke-SyncSql $destination $sql -Transaction $destinationTransaction
        $expected = Invoke-SyncSql $destination "SELECT COUNT_BIG(*) FROM $($table.Stage);" -Transaction $destinationTransaction -Result Scalar
        $actual = Invoke-SyncSql $destination "SELECT COUNT_BIG(*) FROM $($table.Name);" -Transaction $destinationTransaction -Result Scalar
        if ($actual -ne $expected) { throw "Local row count did not match the staged copy for $($table.Name)." }
    }
    $step = 'committing the local refresh'
    $destinationTransaction.Commit()
    Write-Host "Refreshed $($tables.Count) tables in $($localIdentity.InstanceName)/$LocalDatabase."
}
catch {
    # SQL errors such as duplicate keys can include actual field values.
    $cause = $_.Exception.GetBaseException()
    if ($cause -is [System.Data.SqlClient.SqlException]) {
        throw "SQL sync failed while $step (SQL error $($cause.Number))."
    }
    throw
}
finally {
    # Disposal rolls back unfinished transactions and releases the session lock.
    if ($null -ne $destinationTransaction) { $destinationTransaction.Dispose() }
    if ($null -ne $sourceTransaction) { $sourceTransaction.Dispose() }
    if ($null -ne $destination) { $destination.Dispose() }
    if ($null -ne $source) { $source.Dispose() }
}
