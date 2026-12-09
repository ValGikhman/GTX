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
