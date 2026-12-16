# Run after a Debug build with Windows PowerShell (.NET Framework). No database or network calls.
$ErrorActionPreference = 'Stop'
$repoPath = Split-Path $PSScriptRoot -Parent
Add-Type -Path (Join-Path $repoPath 'bin/Common.dll')
Add-Type -Path (Join-Path $repoPath 'bin/Services.dll')
[void][Reflection.Assembly]::LoadFrom((Join-Path $repoPath 'bin/System.Web.Mvc.dll'))
$assembly = [Reflection.Assembly]::LoadFrom((Join-Path $repoPath 'bin/GTX.dll'))
$items = [GTX.Common.MajordomeMenu]::Items
if ($items.Count -ne 16) { throw 'Catalog must cover every Majordome item including Session Acquisition.' }
if (@($items | Group-Object Item | Where-Object Count -ne 1).Count) { throw 'Duplicate menu keys.' }
$locationPermission = [GTX.Common.DashboardPermission]::LocationCode
$locationKey = [GTX.Common.MajordomeMenu]::DashboardSectionKey($locationPermission)
$profilePermission = [GTX.Common.MajordomeItem]::Profile
$profileKey = [GTX.Common.MajordomeMenu]::PermissionKey($profilePermission)
$crewKey = [GTX.Common.SiteAccess]::CrewMessagesPermission
if ($locationKey -cne 'InventoryDashboard.LocationCode') { throw 'The stored Dashboard Location Code key changed.' }
$nonDefaultItems = @('Roles', 'Profile', 'Services', 'SessionAcquisition')
$regularItems = @($items | Where-Object { $_.Item.ToString() -notin $nonDefaultItems })
$regularDefaults = (@($regularItems | ForEach-Object { $_.Item.ToString() }) + $locationKey) -join ','
foreach ($name in @('Owner', 'Tech', 'Manager', 'Sales', 'Support', 'Blogger', 'Detail Team')) {
    $role = New-Object GTX.Models.SiteRoleModel
    $role.Id = 123
    $role.Name = $name
    $role.Permissions = [GTX.Common.MajordomeMenu]::Defaults($name)
    if (($role.Permissions -join ',') -ne $regularDefaults) { throw "Incorrect regular defaults for $name." }
    if ([GTX.Common.SiteAccess]::CanReceiveCrewMessages($role) -or
        [GTX.Common.SiteAccess]::CanSendCrewMessages($role)) { throw "Crew messages were enabled by default for $name." }
    if (![GTX.Common.SiteAccess]::CanViewDashboardSection($role, $locationPermission)) { throw "Default Location Code access missing for $name." }
    foreach ($item in $items) {
        $expected = $item.Item.ToString() -notin $nonDefaultItems
        if ([GTX.Common.SiteAccess]::Can($role, $item.Item) -ne $expected) { throw "Incorrect permission for $name / $($item.Item)." }
    }
    # Existing names, including Owner, must respect permission edits.
    $role.Permissions = @()
    foreach ($item in $items) {
        if ([GTX.Common.SiteAccess]::Can($role, $item.Item)) { throw "Role $name bypassed an edited permission." }
    }
}
$custom = New-Object GTX.Models.SiteRoleModel
$custom.Id = 124
$custom.Name = 'Detail Team'
$custom.Permissions = @('VinDecoder','Appraisal','Roles','Profile','Services','SessionAcquisition')
if (![GTX.Common.SiteAccess]::Can($custom, [GTX.Common.MajordomeItem]::VinDecoder)) { throw 'Custom role grant failed.' }
if (![GTX.Common.SiteAccess]::Can($custom, [GTX.Common.MajordomeItem]::Appraisal)) { throw 'Custom appraisal grant failed.' }
if (![GTX.Common.SiteAccess]::Can($custom, [GTX.Common.MajordomeItem]::Roles) -or [GTX.Common.SiteAccess]::IsMajordome($custom)) {
    throw 'An explicit Roles grant must allow the page while preserving ordinary role identity.'
}
if ([GTX.Common.SiteAccess]::Can($custom, $profilePermission)) {
    throw 'A legacy Profile token activated company profile management.'
}
$custom.Permissions += $profileKey
if (![GTX.Common.SiteAccess]::Can($custom, $profilePermission)) {
    throw 'An explicit Profile grant must allow a regular role to open the page.'
}
if ([GTX.Common.SiteAccess]::Can($custom, [GTX.Common.MajordomeItem]::Services)) {
    throw 'A stored grant bypassed the Services restriction.'
}
if ([GTX.Common.SiteAccess]::Can($custom, [GTX.Common.MajordomeItem]::SessionAcquisition)) {
    throw 'A stored grant bypassed the Session Acquisition restriction.'
}
$custom.Permissions = $null
if ([GTX.Common.SiteAccess]::Can($custom, [GTX.Common.MajordomeItem]::Appraisal)) { throw 'Null permission list must deny access.' }
$custom.Permissions = @('InventoryDashboard')
if ([GTX.Common.SiteAccess]::CanViewDashboardSection($custom, $locationPermission)) { throw 'Dashboard alone granted Location Code access.' }
$custom.Permissions = @($locationKey)
if ([GTX.Common.SiteAccess]::CanViewDashboardSection($custom, $locationPermission)) { throw 'Location Code access bypassed the parent Dashboard permission.' }
$custom.Permissions = @('InventoryDashboard', $locationKey)
if (![GTX.Common.SiteAccess]::CanViewDashboardSection($custom, $locationPermission)) { throw 'Dashboard and Location Code grants did not allow access.' }

$administrator = New-Object GTX.Models.SiteRoleModel
$administrator.Id = [GTX.Common.MajordomeAccount]::Id
$administrator.Name = [GTX.Common.MajordomeAccount]::Name
if (![GTX.Common.SiteAccess]::IsMajordome($administrator)) { throw 'Built-in Majordome identity was not recognized.' }
foreach ($item in $items) {
    if (![GTX.Common.SiteAccess]::Can($administrator, $item.Item)) { throw "Majordome lacks $($item.Item) access." }
}
if (![GTX.Common.SiteAccess]::CanViewDashboardSection($administrator, $locationPermission)) { throw 'Majordome lacks Location Code access.' }

$custom.Permissions = @($crewKey)
if (![GTX.Common.SiteAccess]::CanReceiveCrewMessages($custom) -or
    ![GTX.Common.SiteAccess]::CanSendCrewMessages($custom)) { throw 'An opted-in staff role should send and receive crew messages.' }
$custom.Permissions = @()
if ([GTX.Common.SiteAccess]::CanReceiveCrewMessages($custom) -or
    [GTX.Common.SiteAccess]::CanSendCrewMessages($custom)) { throw 'Clearing the staff role permission must disable crew message access.' }
if (![GTX.Common.SiteAccess]::CanSendCrewMessages($administrator) -or
    ![GTX.Common.SiteAccess]::CanReceiveCrewMessages($administrator)) {
    throw 'The built-in Majordome account must be able to send and receive without an explicit grant.'
}
foreach ($name in @('User', ' USER ', 'Majordome', 'Blog')) {
    $reserved = New-Object GTX.Models.SiteRoleModel -Property @{ Id = 127; Name = $name; Permissions = @($crewKey) }
    if ([GTX.Common.SiteAccess]::CanReceiveCrewMessages($reserved) -or
        [GTX.Common.SiteAccess]::CanSendCrewMessages($reserved)) { throw "Reserved role $name received crew message access." }
}
if ([GTX.Common.SiteAccess]::CanReceiveCrewMessages($null) -or
    [GTX.Common.SiteAccess]::CanSendCrewMessages($null)) { throw 'Anonymous crew message access was allowed.' }

$delegate = New-Object GTX.Models.SiteRoleModel -Property @{
    Id = 125
    Name = 'Role Manager'
    Permissions = @('Roles', 'Appraisal', 'InventoryDashboard')
}
$ordinaryRole = New-Object GTX.Models.SiteRoleModel -Property @{
    Id = 126
    Name = 'Appraiser'
    Permissions = @('Appraisal')
}
$delegateGrants = [GTX.Common.SiteAccess]::GrantableRolePermissions($delegate)
if ((($delegateGrants | Sort-Object) -join ',') -cne 'Appraisal,InventoryDashboard') {
    throw 'A role manager can grant only their own ordinary permissions.'
}
$administratorGrants = [GTX.Common.SiteAccess]::GrantableRolePermissions($administrator)
if ($administratorGrants -notcontains 'Roles' -or $administratorGrants -notcontains $profileKey -or $administratorGrants -contains 'Services') {
    throw 'Majordome must be able to grant Roles and Profile while retaining exclusive Services access.'
}
if ($administratorGrants -notcontains $crewKey -or $delegateGrants -contains $crewKey) {
    throw 'Crew message grants must respect the role manager permission scope.'
}
if (![GTX.Common.SiteAccess]::CanManageRole($delegate, $null) -or
    ![GTX.Common.SiteAccess]::CanManageRole($delegate, $ordinaryRole) -or
    [GTX.Common.SiteAccess]::CanManageRole($delegate, $administrator) -or
    [GTX.Common.SiteAccess]::CanManageRole($delegate, $delegate) -or
    [GTX.Common.SiteAccess]::CanManageRole($ordinaryRole, $null) -or
    [GTX.Common.SiteAccess]::CanManageRole($null, $ordinaryRole)) {
    throw 'Role-management access did not respect the actor or target boundary.'
}
$ordinaryRole.Permissions = @('Roles', 'Appraisal')
if ([GTX.Common.SiteAccess]::CanManageRole($delegate, $ordinaryRole) -or
    ![GTX.Common.SiteAccess]::CanManageRole($administrator, $ordinaryRole)) {
    throw 'A delegated role manager can be managed only by Majordome.'
}
$delegate.Permissions += $profileKey
$ordinaryRole.Permissions = @($profileKey, 'Appraisal')
if ([GTX.Common.SiteAccess]::GrantableRolePermissions($delegate) -contains $profileKey -or
    [GTX.Common.SiteAccess]::CanManageRole($delegate, $ordinaryRole) -or
    ![GTX.Common.SiteAccess]::CanManageRole($administrator, $ordinaryRole)) {
    throw 'Only Majordome may delegate Profile access or manage a role with Profile access.'
}
$ordinaryRole.Permissions = @('InventoryDashboard', $locationKey)
if ([GTX.Common.SiteAccess]::CanManageRole($delegate, $ordinaryRole)) { throw 'Role management bypassed Dashboard child access.' }
$delegate.Permissions += $locationKey
if (![GTX.Common.SiteAccess]::CanManageRole($delegate, $ordinaryRole) -or
    [GTX.Common.SiteAccess]::GrantableRolePermissions($delegate) -notcontains $locationKey) {
    throw 'A delegated role manager could not assign a Dashboard child permission they hold.'
}
$ordinaryRole.Permissions = @('Appraisal', $crewKey)
if ([GTX.Common.SiteAccess]::CanManageRole($delegate, $ordinaryRole)) { throw 'Role management bypassed crew message access.' }
$delegate.Permissions += $crewKey
if (![GTX.Common.SiteAccess]::CanManageRole($delegate, $ordinaryRole) -or
    [GTX.Common.SiteAccess]::GrantableRolePermissions($delegate) -notcontains $crewKey) {
    throw 'A delegated role manager could not assign crew message access they hold.'
}

$generalGuideIds = @(
    'sign-in', 'search-documentation', 'choose-inventory-workspace', 'search-public-inventory',
    'vehicle-details', 'compare-vehicles', 'use-ask-gtx', 'missing-menu-or-access', 'listing-missing-or-outdated'
)
$supportGuideIds = @('inventory-dashboard', 'inventory-upload', 'inventory-import-history', 'decode-a-vin', 'manage-chatbot-commands')
$locationGuideId = 'inventory-dashboard-location-code'
$otherStaffGuideIds = @(
    'edit-vehicle', 'vehicle-images-and-details', 'inventory-price-history', 'research-vehicle-value',
    'calculate-auction-bid', 'batch-appraisal', 'schedule-website-alert', 'publish-blog-post',
    'manage-featured-offer', 'update-staff-profile', 'manage-role-access', 'update-dealership-hours',
    'configure-connected-services', 'inspect-sitemap', 'check-health-and-report'
)
$allGuideIds = $generalGuideIds + $supportGuideIds + $locationGuideId + $otherStaffGuideIds
function Assert-DocumentationIds([string[]]$actual, [string[]]$expected, [string]$scenario) {
    if ((($actual | Sort-Object) -join ',') -cne (($expected | Sort-Object) -join ',')) {
        throw "Documentation IDs for $scenario differed from the expected set. Actual: $($actual -join ', ')."
    }
}

$allIllustrations = @(foreach ($section in [GTX.Models.DocumentationCatalog]::ForRole($administrator)) {
    foreach ($guide in $section.Articles) {
        $visuals = [GTX.Models.DocumentationStepVisuals]::ForArticle($guide.Id)
        if ($visuals.Count -ne $guide.Steps.Count) { throw "Missing step visuals for $($guide.Id)." }
        foreach ($visual in $visuals) {
            if ([string]::IsNullOrWhiteSpace($visual.Label) -or $visual.Icon -cnotmatch '^bi-[a-z0-9-]+$') {
                throw "Invalid step visual label or icon for $($guide.Id)."
            }
        }
        foreach ($illustration in [GTX.Models.DocumentationIllustrations]::ForArticle($administrator, $guide.Id)) {
            if ($illustration.ArticleId -cne $guide.Id -or ($null -ne $illustration.StepNumber -and
                ($illustration.StepNumber -lt 1 -or $illustration.StepNumber -gt $guide.Steps.Count))) {
                throw "Invalid article or step for illustration $($illustration.Id)."
            }
            $illustration
        }
    }
})
$assetIds = @(Get-ChildItem -LiteralPath (Join-Path $repoPath 'App_Data/Documentation') -Filter '*.png' -File | ForEach-Object { $_.BaseName })
Assert-DocumentationIds ($allIllustrations | ForEach-Object { $_.Id }) $assetIds 'registered PNG files'

function Assert-DocumentationAccess($role, [string[]]$expectedGuides, [string]$scenario, [bool]$allowAdministratorImage = $false) {
    $sections = [GTX.Models.DocumentationCatalog]::ForRole($role)
    if (@($sections | Where-Object { $_.Articles.Count -eq 0 }).Count) {
        throw "Documentation exposed an empty section for $scenario."
    }
    $actualGuides = @($sections | ForEach-Object { $_.Articles } | ForEach-Object { $_.Id })
    Assert-DocumentationIds $actualGuides $expectedGuides "$scenario guides"

    $expectedIllustrations = @($allIllustrations | Where-Object {
        $expectedGuides -ccontains $_.ArticleId -and
        ($_.Id -cne 'manage-role-access' -or $allowAdministratorImage) -and
        ($_.Id -cne 'vehicle-images-and-details-full' -or $expectedGuides -ccontains 'research-vehicle-value')
    })
    foreach ($id in $allGuideIds) {
        if ([GTX.Models.DocumentationCatalog]::CanReadArticle($role, $id) -ne ($expectedGuides -ccontains $id)) {
            throw "Direct documentation access for $scenario / $id differed from the visible guide set."
        }
        $actualImages = @([GTX.Models.DocumentationIllustrations]::ForArticle($role, $id) | ForEach-Object { $_.Id })
        $expectedImages = @($expectedIllustrations | Where-Object { $_.ArticleId -ceq $id } | ForEach-Object { $_.Id })
        Assert-DocumentationIds $actualImages $expectedImages "$scenario / $id illustrations"
    }
    $expectedImageIds = @($expectedIllustrations | ForEach-Object { $_.Id })
    foreach ($registered in $allIllustrations) {
        $found = [GTX.Models.DocumentationIllustrations]::Find($role, $registered.Id)
        if (($null -ne $found) -ne ($expectedImageIds -ccontains $registered.Id)) {
            throw "Direct illustration access for $scenario / $($registered.Id) differed from the expected set."
        }
        if ($null -ne $found -and ($found.Id -cne $registered.Id -or $found.ArticleId -cne $registered.ArticleId -or
            $found.StepNumber -ne $registered.StepNumber)) {
            throw "Direct illustration metadata differed for $($registered.Id)."
        }
    }
}

$support = New-Object GTX.Models.SiteRoleModel -Property @{
    Id = 128
    Name = 'Support'
    Permissions = @('InventoryDashboard', 'InventoryManagement', 'VinDecoder', 'ChatBotCommands')
}
$noGrants = New-Object GTX.Models.SiteRoleModel -Property @{ Id = 129; Name = 'Staff without menu grants' }
$locationRole = New-Object GTX.Models.SiteRoleModel -Property @{ Id = 130; Name = 'Dashboard staff'; Permissions = @($locationKey) }
$documentationDelegate = New-Object GTX.Models.SiteRoleModel -Property @{ Id = 131; Name = 'Role Manager'; Permissions = @('Roles') }
Assert-DocumentationAccess $null @() 'anonymous'
Assert-DocumentationAccess $noGrants $generalGuideIds 'staff without menu grants'
Assert-DocumentationAccess $support ($generalGuideIds + $supportGuideIds) 'Support with four menu grants'
Assert-DocumentationAccess $locationRole $generalGuideIds 'Location Code without Dashboard'
$locationRole.Permissions += 'InventoryDashboard'
Assert-DocumentationAccess $locationRole ($generalGuideIds + @('inventory-dashboard', $locationGuideId)) 'Dashboard and Location Code'
$locationRole.Permissions = @('InventoryDashboard')
Assert-DocumentationAccess $locationRole ($generalGuideIds + 'inventory-dashboard') 'Dashboard after Location Code revocation'
Assert-DocumentationAccess $documentationDelegate ($generalGuideIds + 'manage-role-access') 'delegated Roles'
Assert-DocumentationAccess $administrator $allGuideIds 'Majordome' $true

$inventoryGuideIds = @('edit-vehicle', 'vehicle-images-and-details', 'inventory-price-history')
$appraisalGuideIds = @('research-vehicle-value', 'calculate-auction-bid', 'batch-appraisal')
$taskIllustrationIds = @('vehicle-images-and-details', 'vehicle-tasks-images', 'vehicle-tasks-dataone', 'vehicle-tasks-story')
$vehicleToolsRole = New-Object GTX.Models.SiteRoleModel -Property @{ Id = 132; Name = 'Vehicle staff'; Permissions = @('Inventory') }
Assert-DocumentationAccess $vehicleToolsRole ($generalGuideIds + $inventoryGuideIds) 'Inventory only'
$taskImages = [GTX.Models.DocumentationIllustrations]::ForArticle($vehicleToolsRole, 'vehicle-images-and-details')
Assert-DocumentationIds ($taskImages | ForEach-Object { $_.Id }) $taskIllustrationIds 'Inventory-only Tasks illustrations'
for ($step = 1; $step -lt $taskIllustrationIds.Count; $step++) {
    $taskImage = [GTX.Models.DocumentationIllustrations]::Find($vehicleToolsRole, $taskIllustrationIds[$step])
    if ($taskImage.StepNumber -ne $step) { throw "Wrong step assigned to $($taskImage.Id)." }
}
$vehicleToolsRole.Permissions += 'Appraisal'
Assert-DocumentationAccess $vehicleToolsRole ($generalGuideIds + $inventoryGuideIds + $appraisalGuideIds) 'Inventory and Appraisal'
$taskImages = [GTX.Models.DocumentationIllustrations]::ForArticle($vehicleToolsRole, 'vehicle-images-and-details')
Assert-DocumentationIds ($taskImages | ForEach-Object { $_.Id }) ($taskIllustrationIds + 'vehicle-images-and-details-full') 'Inventory and Appraisal Tasks illustrations'
$vehicleToolsRole.Permissions = @('Appraisal')
Assert-DocumentationAccess $vehicleToolsRole ($generalGuideIds + $appraisalGuideIds) 'Appraisal only'
$taskImages = [GTX.Models.DocumentationIllustrations]::ForArticle($vehicleToolsRole, 'vehicle-images-and-details')
Assert-DocumentationIds ($taskImages | ForEach-Object { $_.Id }) @() 'Appraisal-only Tasks illustrations'

if ([GTX.Common.SiteAccess]::CanViewDashboardSection($null, $locationPermission) -or
    [GTX.Common.SiteAccess]::CanViewDashboardSection($administrator, [Enum]::ToObject([GTX.Common.DashboardPermission], 999))) {
    throw 'An anonymous request or an undefined Dashboard permission was granted access.'
}
if ([GTX.Common.SiteAccess]::Can($administrator, [Enum]::ToObject([GTX.Common.MajordomeItem], 999))) { throw 'An undefined menu item must not become authorized.' }
$custom.Name = 'Majordome'
$custom.Permissions = @('Roles', $profileKey, 'Services')
if ([GTX.Common.SiteAccess]::IsMajordome($custom) -or
    [GTX.Common.SiteAccess]::Can($custom, [GTX.Common.MajordomeItem]::Roles) -or
    [GTX.Common.SiteAccess]::Can($custom, [GTX.Common.MajordomeItem]::Profile) -or
    [GTX.Common.SiteAccess]::Can($custom, [GTX.Common.MajordomeItem]::Services)) { throw 'A database role named Majordome impersonated the built-in identity.' }
$administrator.Name = 'Owner'
if ([GTX.Common.SiteAccess]::IsMajordome($administrator)) { throw 'Reserved numeric identity alone must not grant Majordome access.' }
if ([GTX.Common.SiteAccess]::Can($administrator, [GTX.Common.MajordomeItem]::Appraisal)) { throw 'A non-Majordome role must not use the reserved numeric identity.' }
if ([GTX.Common.SiteAccess]::IsMajordome($null)) { throw 'Anonymous request recognized as Majordome.' }
foreach ($item in $items) {
    if ([GTX.Common.SiteAccess]::Can($null, $item.Item)) { throw 'Anonymous access allowed.' }
    if ([GTX.Common.MajordomeMenu]::ForRequest($item.Controller, $item.Action) -ne $item.Item) { throw "Wrong route permission for $($item.Item)" }
}
if ([GTX.Common.MajordomeMenu]::ForRequest('Majordome','AppraisalResearch') -ne [GTX.Common.MajordomeItem]::Appraisal) { throw 'Research bypasses appraisal permission.' }
if ([GTX.Common.MajordomeMenu]::ForRequest('Majordome','GetUpdatedItems') -ne [GTX.Common.MajordomeItem]::Inventory) { throw 'Inventory refresh bypasses permission.' }
if ([GTX.Common.MajordomeMenu]::ForRequest('Majordome','SessionAcquisitionDetails') -ne [GTX.Common.MajordomeItem]::SessionAcquisition) { throw 'Session details must use the Session Acquisition permission.' }
if ([GTX.Common.MajordomeMenu]::ForRequest('InventoryManagement','GetInventoryDashboardVehicleDetails') -ne [GTX.Common.MajordomeItem]::InventoryDashboard) { throw 'Dashboard AJAX permission mismatch.' }
if ([GTX.Common.MajordomeMenu]::ForRequest('Profile','Index') -ne [GTX.Common.MajordomeItem]::Profile) { throw 'Profile GET/POST Index permission mismatch.' }
if ([GTX.Common.MajordomeMenu]::ForRequest('Profile','Save') -ne [GTX.Common.MajordomeItem]::Profile) { throw 'Profile write permission mismatch.' }
if ([GTX.Common.MajordomeMenu]::ForRequest('Services','Index') -ne [GTX.Common.MajordomeItem]::Services) { throw 'Services GET permission mismatch.' }
if ([GTX.Common.MajordomeMenu]::ForRequest('Services','Save') -ne [GTX.Common.MajordomeItem]::Services) { throw 'Services write permission mismatch.' }
if ([int][GTX.Common.MajordomeItem]::Roles -ne 12 -or [int][GTX.Common.MajordomeItem]::Profile -ne 13) { throw 'Existing menu identifiers must remain stable.' }
if ([int][GTX.Common.MajordomeItem]::Services -ne 14) { throw 'Services must append to the existing menu identifiers.' }

# Command rows must hide the private account name without altering audit records.
$commandController = $assembly.GetType('GTX.Controllers.ChatBotCommandsController', $true)
$buildRow = $commandController.GetMethod('BuildRow', [Reflection.BindingFlags]'NonPublic,Static')
if (!$buildRow -or $buildRow.GetParameters().Count -ne 2) { throw 'Command-row authorization projection is missing.' }
$lesson = New-Object Services.ChatBotNavigationLesson
$lesson.ActionKey = 'all_inventory'
$lesson.Phrase = 'Show inventory'
foreach ($actorName in @('Majordome', 'majordome', ' MAJORDOME ')) {
    $lesson.CreatedByRole = $actorName
    $regularRow = $buildRow.Invoke($null, [object[]]@($lesson.PSObject.BaseObject, $false))
    $administratorRow = $buildRow.Invoke($null, [object[]]@($lesson.PSObject.BaseObject, $true))
    if ($regularRow.CreatedByRole -cne 'Administrator') { throw 'A regular-role command row disclosed the hidden administrator name.' }
    if ($administratorRow.CreatedByRole -cne $actorName -or $lesson.CreatedByRole -cne $actorName) {
        throw 'Administrator display or stored audit identity was changed.'
    }
}
foreach ($actorName in @('Owner', 'Manager', 'Detail Team', $null)) {
    $lesson.CreatedByRole = $actorName
    $expectedActorName = $lesson.CreatedByRole
    foreach ($revealAdministrator in @($false, $true)) {
        $row = $buildRow.Invoke($null, [object[]]@($lesson.PSObject.BaseObject, $revealAdministrator))
        if ($row.CreatedByRole -cne $expectedActorName -or $lesson.CreatedByRole -cne $expectedActorName) {
            throw 'An ordinary or missing audit role name was changed.'
        }
    }
}
Write-Output 'PASS: role defaults, delegated role-management scope, crew message access, Dashboard child permissions, reserved identity and pages, route mapping, hidden command-row administrator identity, and documentation guide, step visual, and illustration checks.'
