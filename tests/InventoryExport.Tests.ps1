# Run after a Debug build with Windows PowerShell (.NET Framework). No database calls.
param([string]$binPath = (Join-Path (Split-Path $PSScriptRoot -Parent) 'bin'))
$ErrorActionPreference = 'Stop'
Add-Type -Path (Join-Path $binPath 'Common.dll')
[void][Reflection.Assembly]::LoadFrom((Join-Path $binPath 'Services.dll'))
$gtx = [Reflection.Assembly]::LoadFrom((Join-Path $binPath 'GTX.dll'))
$rowType = $gtx.GetType('GTX.InventoryEntryDateStore+EntryEvent', $true)
$selector = $gtx.GetType('GTX.InventoryEntryDateStore', $true).GetMethod(
    'SelectEntryDate', [Reflection.BindingFlags]'NonPublic,Static')

function New-InventoryEvent($id, [Services.InventoryUploadStatus]$status, $vin, [datetime]$date) {
    $row = [Activator]::CreateInstance($rowType, $true)
    $row.Id = [long]$id
    $row.Status = [int]$status
    $row.VIN = $vin
    $row.DateCreated = $date
    return $row
}

function Assert-EntryDate($description, $vin, $expected, [object[]]$events) {
    $rows = [Array]::CreateInstance($rowType, $events.Count)
    [Array]::Copy($events, $rows, $events.Count)
    $actual = $selector.Invoke($null, @($rows, $vin))
    if ($actual -ne $expected -or ($null -ne $actual -and $actual.Kind -ne [DateTimeKind]::Utc)) {
        throw "$description expected '$expected' in UTC, got '$actual'."
    }
}

$oldDate = [datetime]'2026-10-02T10:00:00'
$removalDate = [datetime]'2026-10-07T10:00:00'
$entryDate = [datetime]'2026-11-09T14:30:00'
$updateDate = [datetime]'2026-11-12T16:00:00'
$vin = '1G1PC5SH3C7129155'
$differentVin = '3FA6P0HD0GR233987'

Assert-EntryDate 'Updates and ordinary imports keep the initial entry timestamp' $vin $entryDate @(
    (New-InventoryEvent 1 Insert " $($vin.ToLowerInvariant()) " $entryDate),
    (New-InventoryEvent 2 Update $vin $updateDate),
    (New-InventoryEvent 3 Current $vin $updateDate.AddDays(1)))

Assert-EntryDate 'A re-added vehicle starts a new stint even when it keeps its stock and VIN' $vin $entryDate @(
    (New-InventoryEvent 4 Update $vin $updateDate),
    (New-InventoryEvent 1 Insert $vin $oldDate),
    (New-InventoryEvent 3 Insert $vin $entryDate),
    (New-InventoryEvent 2 Remove $vin $removalDate))

Assert-EntryDate 'Insertion after removal remains the latest event when audit timestamps tie' $vin $entryDate @(
    (New-InventoryEvent 1 Insert $vin $oldDate),
    (New-InventoryEvent 2 Remove $vin $entryDate),
    (New-InventoryEvent 3 Insert $vin $entryDate))

Assert-EntryDate 'The first update with the new VIN records an in-place replacement' $vin $entryDate @(
    (New-InventoryEvent 1 Insert $vin $oldDate),
    (New-InventoryEvent 2 Update $differentVin $removalDate),
    (New-InventoryEvent 3 Update $vin $entryDate),
    (New-InventoryEvent 4 Update $vin $updateDate))

Assert-EntryDate 'An intervening removal makes the old insertion inapplicable' $vin $null @(
    (New-InventoryEvent 1 Insert $vin $oldDate),
    (New-InventoryEvent 2 Remove $vin $removalDate),
    (New-InventoryEvent 3 Update $vin $updateDate))

Assert-EntryDate 'An insertion for another VIN does not apply to this stock reuse' $vin $null @(
    (New-InventoryEvent 1 Insert $vin $oldDate),
    (New-InventoryEvent 2 Insert $differentVin $entryDate))

Assert-EntryDate 'A legacy update without an insertion or VIN transition is inconclusive' $vin $null @(
    (New-InventoryEvent 1 Update $vin $entryDate),
    (New-InventoryEvent 2 Update $vin $updateDate))

Assert-EntryDate 'No audit history leaves the entry date unspecified' $vin $null @()

Write-Output 'PASS: inventory entry dates follow recorded additions and VIN transitions and ignore earlier inventory stints.'

Add-Type -AssemblyName Microsoft.VisualBasic
$format = [GTX.Common.InventoryExports]::Formats[[GTX.Common.InventoryExportProvider]::AutoRaptor]
foreach ($date in @($oldDate, $entryDate)) {
    if ($format.GetFileName($date) -cne 'vehicles.csv') { throw 'AutoRaptor requires the fixed lowercase vehicles.csv filename.' }
}

function New-ExportRow([string]$stock, [string]$description) {
    $vehicle = [GTX.Models.GTX]::new()
    $vehicle.Stock = $stock
    $vehicle.VIN = $vin
    $vehicle.Story = [Services.Story]::new()
    $vehicle.Story.HtmlContent = $description
    $row = [GTX.Common.InventoryExportVehicle]::new()
    $row.Vehicle = $vehicle
    $row
}

function Assert-ExportField($row, [string]$field, [string]$expected) {
    if ($row[$field] -cne $expected) { throw "Expected $field to be '$expected', got '$($row[$field])'." }
}

$recorded = New-ExportRow 'Audit' ('<p>Comfortable seats, smooth ride.</p><p>Includes U.S. ' + ('equipment ' * 26) + 'throughout.</p>')
$recorded.EntryDate = $entryDate.Date
$recorded.Vehicle.ArrivalDate = '10/01/2026'
$recorded.Vehicle.InternetPrice = 12345
$recorded.Vehicle.RetailPrice = 15000
$photoBase = 'https://photos.example.test/cdn-cgi/image/width=800,height=600'
$recorded.PhotoUrls = [string[]]@("$photoBase/Stock/Photo.jpg", "$photoBase/stock/photo.jpg")

$legacy = New-ExportRow 'Legacy' ('<p>' + ('Automatic transmission with ' * 12) + 'traction control.</p>')
$legacy.Vehicle.ArrivalDate = '10/02/2026'
$legacy.Vehicle.RetailPrice = 15000

$missing = New-ExportRow 'Missing' '<p>Includes &quot;Sport&quot; trim, plus 19&quot; wheels.</p>'
$rows = [GTX.Common.InventoryExportVehicle[]]@($recorded, $legacy, $missing)
$csv = [Text.Encoding]::ASCII.GetString($format.Create('GTX', $rows))
if (!$csv.Contains('"Includes ""Sport"" trim, plus 19"" wheels."')) { throw 'Embedded quotes must be doubled in CSV.' }
$parser = [Microsoft.VisualBasic.FileIO.TextFieldParser]::new([IO.StringReader]::new($csv))
try {
    $parser.SetDelimiters(',')
    $headers = $parser.ReadFields()
    $parsed = @()
    for ($index = 0; $index -lt $rows.Count; $index++) {
        $values = $parser.ReadFields()
        if ($values.Length -ne $headers.Length) { throw 'An inventory row does not match the header column count.' }
        $mapped = @{}
        for ($column = 0; $column -lt $headers.Length; $column++) { $mapped[$headers[$column]] = $values[$column] }
        Assert-ExportField $mapped 'new_or_used' 'used'
        Assert-ExportField $mapped 'is_new' ''
        Assert-ExportField $mapped 'is_used' ''
        if ($mapped['description'].Length -gt 255) { throw 'Description exceeds the AutoRaptor limit.' }
        $parsed += $mapped
    }
    Assert-ExportField $parsed[0] 'entry_date' '11/09/2026'
    Assert-ExportField $parsed[0] 'list_price' '12345.00'
    Assert-ExportField $parsed[0] 'photo_urls' "$photoBase/Stock/Photo.jpg $photoBase/stock/photo.jpg"
    Assert-ExportField $parsed[0] 'description' 'Comfortable seats, smooth ride.'
    Assert-ExportField $parsed[1] 'entry_date' '10/02/2026'
    Assert-ExportField $parsed[1] 'list_price' '15000.00'
    if ($parsed[1]['description'] -notmatch '\b(Automatic|transmission|with)$') { throw 'A description with no fitting sentence ended mid-word.' }
    Assert-ExportField $parsed[2] 'entry_date' ''
    Assert-ExportField $parsed[2] 'list_price' ''
    Assert-ExportField $parsed[2] 'photo_urls' ''
    Assert-ExportField $parsed[2] 'description' 'Includes "Sport" trim, plus 19" wheels.'
} finally { $parser.Dispose() }
Write-Output 'PASS: AutoRaptor filename, status, dates, available prices and photos, and description formatting.'

$jobs = $gtx.GetType('GTX.Common.InventoryDeliveryJobs', $true)
$jobStart = $jobs.GetMethod('Start', [Reflection.BindingFlags]'NonPublic,Static')
$jobRead = $jobs.GetMethod('Read', [Reflection.BindingFlags]'NonPublic,Static')
$jobReadForStart = $jobs.GetMethod('ReadForStart', [Reflection.BindingFlags]'NonPublic,Static')
$receiptType = $gtx.GetType('GTX.Common.InventoryDeliveryReceipt', $true)
$receiptFlags = [Reflection.BindingFlags]'NonPublic,Instance'
$receiptConstructor = $receiptType.GetConstructors($receiptFlags)[0]
$receiptSuccess = $receiptType.GetProperty('Success', $receiptFlags)
$receiptMessage = $receiptType.GetProperty('Message', $receiptFlags)
$senderType = $jobStart.GetParameters()[4].ParameterType
$provider = [GTX.Common.InventoryExportProvider]::AutoRaptor
$otherProvider = [Enum]::ToObject([GTX.Common.InventoryExportProvider], 999)
$expectedReceipt = $receiptConstructor.Invoke([object[]]@($true, 'Fixture delivery verified.', $false))
$sendState = [pscustomobject]@{ Calls = 0; FirstStep = $null; AfterCacheClear = $null }
$successfulSend = [Management.Automation.LanguagePrimitives]::ConvertTo({
    param([Action[string]]$reportProgress)
    $sendState.Calls++
    if ($sendState.Calls -eq 1) {
        $reportProgress.Invoke('Checking the fixture feed.')
        $sendState.FirstStep = Read-DeliveryJob $deliveryId $owner
        [AppCache]::ClearAll()
        $reportProgress.Invoke('Sending the fixture file.')
        $sendState.AfterCacheClear = Read-DeliveryJob $deliveryId $owner
    }
    $expectedReceipt
}, $senderType)
$failedSend = [Management.Automation.LanguagePrimitives]::ConvertTo({
    throw [InvalidOperationException]::new('Fixture delivery failure.')
}, $senderType)
$queuedJobs = [Collections.Generic.List[Action[Threading.CancellationToken]]]::new()
$enqueue = [Action[Action[Threading.CancellationToken]]] { param($callback) $queuedJobs.Add($callback) }
$rejectQueue = [Action[Action[Threading.CancellationToken]]] {
    throw [InvalidOperationException]::new('Fixture queue rejection.')
}

function Start-DeliveryJob([guid]$id, [string]$owner, $queue, $send, [GTX.Common.InventoryExportProvider]$jobProvider = $provider) {
    $jobStart.Invoke($null, [object[]]@($id, $owner, $jobProvider, $queue, $send))
}

function Read-DeliveryJob([guid]$id, [string]$owner) {
    $jobRead.Invoke($null, [object[]]@($id, $owner))
}

function Read-DeliveryJobForStart([guid]$id, [string]$owner, [GTX.Common.InventoryExportProvider]$jobProvider) {
    $jobReadForStart.Invoke($null, [object[]]@($id, $owner, $jobProvider))
}

function Assert-FailedReceipt($receipt, [string]$expectedMessage) {
    if ($null -eq $receipt -or $receiptSuccess.GetValue($receipt) -or
        $receiptMessage.GetValue($receipt) -notlike "*$expectedMessage*") {
        throw "Expected a failed delivery receipt explaining '$expectedMessage'."
    }
}

function Assert-DeliveryReplayRejected($status) {
    if (!$status.Item1 -or $null -ne $status.Item3) {
        throw 'An existing delivery ID must reject a mismatched replay without exposing progress.'
    }
    Assert-FailedReceipt $status.Item2 'Start a new inventory delivery'
}

$deliveryId = [guid]::NewGuid()
$concurrentId = [guid]::NewGuid()
$owner = 'inventory-session'
$otherOwner = 'another-session'
$firstStart = Start-DeliveryJob $deliveryId $owner $enqueue $successfulSend
$repeatStart = Start-DeliveryJob $deliveryId $owner $enqueue $successfulSend
if ($null -ne $firstStart -or $null -ne $repeatStart -or $queuedJobs.Count -ne 1) {
    throw 'A pending delivery ID must queue exactly one job.'
}
$pending = Read-DeliveryJob $deliveryId $owner
if (!$pending.Item1 -or $null -ne $pending.Item2 -or $null -ne $pending.Item3) {
    throw 'A queued delivery must be visible to its owner before work or progress starts.'
}
$pendingReplay = Read-DeliveryJobForStart $deliveryId $owner $provider
if (!$pendingReplay.Item1 -or $null -ne $pendingReplay.Item2 -or $null -ne $pendingReplay.Item3) {
    throw 'A matching replay must see an existing pending delivery before export generation.'
}
$unknownReplay = Read-DeliveryJobForStart $concurrentId $owner $provider
if ($unknownReplay.Item1 -or $null -ne $unknownReplay.Item2 -or $null -ne $unknownReplay.Item3) {
    throw 'A new delivery ID must be available for export generation.'
}
Assert-DeliveryReplayRejected (Read-DeliveryJobForStart $deliveryId $owner $otherProvider)
Assert-DeliveryReplayRejected (Read-DeliveryJobForStart $deliveryId $otherOwner $provider)
Assert-FailedReceipt (Start-DeliveryJob $deliveryId $owner $enqueue $successfulSend $otherProvider) 'Start a new inventory delivery'
Assert-FailedReceipt (Start-DeliveryJob $deliveryId $otherOwner $enqueue $successfulSend) 'Start a new inventory delivery'
Assert-FailedReceipt (Start-DeliveryJob $concurrentId $owner $enqueue $successfulSend) 'already in progress'
if ($queuedJobs.Count -ne 1) { throw 'A rejected delivery must not queue work.' }

$queuedJobs[0].Invoke([Threading.CancellationToken]::None)
$firstStep = $sendState.FirstStep
$afterCacheClear = $sendState.AfterCacheClear
if (!$firstStep.Item1 -or $null -ne $firstStep.Item2 -or $firstStep.Item3 -cne 'Checking the fixture feed.' -or
    !$afterCacheClear.Item1 -or $null -ne $afterCacheClear.Item2 -or $afterCacheClear.Item3 -cne 'Sending the fixture file.') {
    throw 'The delivery step must advance while pending, even after the application cache is cleared.'
}
[AppCache]::ClearAll()
$completed = Read-DeliveryJob $deliveryId $owner
$completedReplay = Read-DeliveryJobForStart $deliveryId $owner $provider
$completedStart = Start-DeliveryJob $deliveryId $owner $enqueue $successfulSend
$privateStatus = Read-DeliveryJob $deliveryId $otherOwner
if (!$completed.Item1 -or ![object]::ReferenceEquals($completed.Item2, $expectedReceipt) -or
    !$completedReplay.Item1 -or ![object]::ReferenceEquals($completedReplay.Item2, $expectedReceipt) -or
    ![object]::ReferenceEquals($completedStart, $expectedReceipt) -or $sendState.Calls -ne 1 -or $queuedJobs.Count -ne 1) {
    throw 'The completed receipt must be recoverable without queueing or sending again.'
}
if ($privateStatus.Item1 -or $null -ne $privateStatus.Item2 -or $null -ne $privateStatus.Item3) {
    throw 'A different owner must not read the completed receipt or its progress.'
}
Assert-DeliveryReplayRejected (Read-DeliveryJobForStart $deliveryId $owner $otherProvider)
Assert-DeliveryReplayRejected (Read-DeliveryJobForStart $deliveryId $otherOwner $provider)
Assert-FailedReceipt (Start-DeliveryJob $deliveryId $owner $enqueue $successfulSend $otherProvider) 'Start a new inventory delivery'
if ($queuedJobs.Count -ne 1) { throw 'A mismatched completed delivery must not queue work.' }

$failedStart = Start-DeliveryJob $concurrentId $owner $enqueue $failedSend
if ($null -ne $failedStart -or $queuedJobs.Count -ne 2) { throw 'A completed delivery must release its provider slot.' }
$queuedJobs[1].Invoke([Threading.CancellationToken]::None)
$failedStatus = Read-DeliveryJob $concurrentId $owner
if (!$failedStatus.Item1) { throw 'A delivery that throws must keep its receipt.' }
Assert-FailedReceipt $failedStatus.Item2 'could not be confirmed'

$canceledId = [guid]::NewGuid()
$canceledStart = Start-DeliveryJob $canceledId $owner $enqueue $successfulSend
if ($null -ne $canceledStart -or $queuedJobs.Count -ne 3) { throw 'A failed delivery must release its provider slot.' }
$queuedJobs[2].Invoke([Threading.CancellationToken]::new($true))
$canceledStatus = Read-DeliveryJob $canceledId $owner
if (!$canceledStatus.Item1 -or $sendState.Calls -ne 1) { throw 'Canceled work must keep a receipt without calling the sender.' }
Assert-FailedReceipt $canceledStatus.Item2 'stopped before it started'

$rejectedId = [guid]::NewGuid()
$rejected = Start-DeliveryJob $rejectedId $owner $rejectQueue $successfulSend
Assert-FailedReceipt $rejected 'could not start'
$rejectedStatus = Read-DeliveryJob $rejectedId $owner
if (!$rejectedStatus.Item1 -or ![object]::ReferenceEquals($rejectedStatus.Item2, $rejected)) {
    throw 'A queue rejection must release the provider slot and keep its receipt.'
}

$nextId = [guid]::NewGuid()
$nextStart = Start-DeliveryJob $nextId $owner $enqueue $successfulSend
if ($null -ne $nextStart -or $queuedJobs.Count -ne 4) { throw 'A delivery should be allowed after a queue rejection.' }
$queuedJobs[3].Invoke([Threading.CancellationToken]::None)
$nextStatus = Read-DeliveryJob $nextId $owner
if (!$nextStatus.Item1 -or ![object]::ReferenceEquals($nextStatus.Item2, $expectedReceipt) -or $sendState.Calls -ne 2) {
    throw 'A new delivery should complete normally after a previous queue rejection.'
}
Write-Output 'PASS: delivery receipts and progress survive application cache clearing, deduplicate jobs by owner and provider, and release the provider slot.'
