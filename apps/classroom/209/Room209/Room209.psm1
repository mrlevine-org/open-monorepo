# 209: lab logins driven by Canvas rosters. Nothing here changes Canvas. The only commands that change the lab server
# are the -Apply steps (Sync-LabAccounts), and they run only a plan Mr. Levine has already seen in a preview (ADR 0005).
Set-StrictMode -Version Latest

function Import-209Config {
    param([string]$Path = (Join-Path $env:USERPROFILE 'Secrets\209.config.psd1'))
    if (-not (Test-Path $Path)) { throw "No settings file at $Path. Copy config\209.config.example.psd1 there and fill it in." }
    $config = Import-PowerShellDataFile $Path
    foreach ($key in 'CanvasEnvFile', 'ComputerName', 'StudentsOU', 'ReportFolder') {
        if (-not $config.ContainsKey($key) -or -not $config[$key]) { throw "Settings file is missing $key." }
    }
    $config
}

# Reads KEY=value lines. Returns a hashtable; callers must never print it (it holds the Canvas token).
function Read-EnvFile {
    param([Parameter(Mandatory)][string]$Path)
    $values = @{}
    foreach ($line in Get-Content $Path) {
        if ($line -match '^\s*([^#=\s]+)\s*=\s*(.*?)\s*$') { $values[$Matches[1]] = $Matches[2].Trim('"', "'") }
    }
    $values
}

function Get-NextPageUrl($Link) {
    if ((@($Link) -join ', ') -match '<([^>]+)>;\s*rel="next"') { $Matches[1] }
}

function Get-CanvasRoster {
    param([Parameter(Mandatory)][hashtable]$Config)
    $canvas = Read-EnvFile $Config.CanvasEnvFile
    if (-not $canvas.CANVAS_BASE_URL -or -not $canvas.CANVAS_TOKEN) { throw 'The Canvas env file needs CANVAS_BASE_URL and CANVAS_TOKEN.' }
    $base = $canvas.CANVAS_BASE_URL.TrimEnd('/')
    $headers = @{ Authorization = "Bearer $($canvas.CANVAS_TOKEN)" }
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

    function Get-AllPages([string]$Url) {
        $items = @()
        while ($Url) {
            $response = Invoke-WebRequest -Uri $Url -Headers $headers -UseBasicParsing
            $items += @($response.Content | ConvertFrom-Json)
            $Url = $null
            $Url = Get-NextPageUrl $response.Headers.Link
        }
        $items
    }

    $courses = Get-AllPages "$base/api/v1/courses?enrollment_type=teacher&enrollment_state=active&state[]=available&per_page=100"
    foreach ($course in $courses) {
        $sections = @{}
        foreach ($section in (Get-AllPages "$base/api/v1/courses/$($course.id)/sections?per_page=100")) { $sections[[string]$section.id] = $section.name }
        foreach ($enrollment in (Get-AllPages "$base/api/v1/courses/$($course.id)/enrollments?type[]=StudentEnrollment&state[]=active&per_page=100")) {
            [pscustomobject]@{
                Course   = $course.name
                Section  = $sections[[string]$enrollment.course_section_id]
                Name     = $enrollment.user.name
                SortName = $enrollment.user.sortable_name
                LoginId  = $enrollment.user.login_id
                CanvasId = $enrollment.user.id
            }
        }
    }
}

function Get-LabAccounts {
    param([Parameter(Mandatory)][hashtable]$Config)
    Invoke-Command -ComputerName $Config.ComputerName -ArgumentList $Config.StudentsOU -ScriptBlock {
        param($ou)
        Get-ADUser -Filter * -SearchBase $ou -Properties DisplayName, Enabled, LockedOut, LastLogonDate, whenCreated, EmployeeID, Description, MemberOf |
            Select-Object SamAccountName, UserPrincipalName, Name, DisplayName, Enabled, LockedOut, LastLogonDate, whenCreated, EmployeeID, Description,
                @{ n = 'Groups'; e = { @($_.MemberOf | ForEach-Object { ($_ -split ',')[0] -replace '^CN=', '' }) } }
    } | Select-Object SamAccountName, UserPrincipalName, Name, DisplayName, Enabled, LockedOut, LastLogonDate, whenCreated, EmployeeID, Description, Groups
}

function ConvertTo-MatchKey([string]$Text) { ($Text -replace '[^A-Za-z0-9]', '').ToLower() }

# A property's value, or $null when the object doesn't have it (StrictMode would throw).
function Get-Prop($Object, [string]$Name) {
    $property = $Object.PSObject.Properties[$Name]
    if ($property) { $property.Value } else { $null }
}

function New-AccountIndex([object[]]$Accounts) {
    $index = @{ ByEmployeeId = @{}; ByUsername = @{}; ByDisplayName = @{} }
    foreach ($account in $Accounts) {
        $index.ByUsername[(ConvertTo-MatchKey $account.SamAccountName)] = $account
        $key = ConvertTo-MatchKey (Get-Prop $account 'DisplayName')
        if ($key) { $index.ByDisplayName[$key] = $account }
        $id = [string](Get-Prop $account 'EmployeeID')
        if ($id) { $index.ByEmployeeId[$id] = $account }
    }
    $index
}

# One row per student (by Canvas ID), with every period they are in.
function Join-Students {
    param([Parameter(Mandatory)][object[]]$Roster)
    foreach ($group in ($Roster | Group-Object CanvasId)) {
        $first = $group.Group[0]
        $periods = $group.Group | ForEach-Object { (($_.Section -split ' - ')[-1]) + ' ' + (($_.Course -split ' - ')[0]) } | Sort-Object -Unique
        $parts = ([string]$first.SortName) -split ',\s*', 2
        [pscustomobject]@{
            CanvasId  = $first.CanvasId
            Name      = $first.Name
            GivenName = if ($parts.Count -gt 1) { $parts[1] } else { '' }
            Surname   = $parts[0]
            LoginId   = $first.LoginId
            Periods   = $periods -join '; '
        }
    }
}

# Matches a student to a lab account: the Canvas ID recorded on the account, then the Canvas login_id as username,
# else the account's full display name (older accounts). Never by first initial + last name: that matched new students
# to a sibling's or another student's old account (#256).
function Find-LabAccount {
    param([Parameter(Mandatory)]$Student, [Parameter(Mandatory)][hashtable]$Index)
    $hit = $Index.ByEmployeeId[[string]$Student.CanvasId]
    if ($hit) { return @($hit) }
    $hit = $Index.ByUsername[(ConvertTo-MatchKey $Student.LoginId)]
    if ($hit) { return @($hit) }
    $hit = $Index.ByDisplayName[(ConvertTo-MatchKey $Student.Name)]
    if ($hit) { return @($hit) }
    @()
}

function New-StatusReport {
    param(
        [Parameter(Mandatory)][object[]]$Students,
        [Parameter(Mandatory)][object[]]$Accounts,
        [datetime]$Now = (Get-Date),
        [int]$StaleDays = 30
    )
    $index = New-AccountIndex $Accounts

    $missing = @(); $lockedOut = @(); $notSignedIn = @(); $turnedOff = @(); $matchedNames = @{}
    foreach ($student in $Students) {
        $hits = @(Find-LabAccount $student $index)
        if ($hits.Count -eq 0) {
            $missing += [pscustomobject]@{ Student = $student.Name; Periods = $student.Periods; Username = $student.LoginId }
            continue
        }
        $account = $hits[0]
        $matchedNames[$account.SamAccountName] = $true
        $last = $account.LastLogonDate
        $days = if ($last) { [int]($Now - $last).TotalDays } else { $null }
        $row = [pscustomobject]@{ Student = $student.Name; Periods = $student.Periods; Account = $account.SamAccountName; LastSignIn = $last; DaysSince = $days }
        if (-not $account.Enabled) { $turnedOff += $row; continue }
        if ($account.LockedOut) { $lockedOut += $row }
        if (-not $last -or $days -ge $StaleDays) { $notSignedIn += $row }
    }

    [pscustomobject]@{
        StudentCount      = @($Students).Count
        Missing           = $missing
        LockedOut         = $lockedOut
        NotSignedIn       = $notSignedIn
        TurnedOff         = $turnedOff
        UnmatchedAccounts = @($Accounts | Where-Object { -not $matchedNames[$_.SamAccountName] }).Count
        StaleDays         = $StaleDays
    }
}

function Show-LabStatus {
    <#
    .SYNOPSIS
    Who is missing an account, locked out, or hasn't signed in lately. Read-only.
    .NOTES
    LastLogonDate comes from Active Directory and can lag by up to about 14 days.
    #>
    param(
        [int]$StaleDays = 30,
        [string]$Period,
        [switch]$Detail,
        [string]$ConfigPath
    )
    $config = if ($ConfigPath) { Import-209Config $ConfigPath } else { Import-209Config }
    $students = @(Join-Students (Get-CanvasRoster $config))
    if ($Period) { $students = @($students | Where-Object { $_.Periods -like "*$Period*" }) }
    $report = New-StatusReport -Students $students -Accounts @(Get-LabAccounts $config) -StaleDays $StaleDays

    $folder = Join-Path $config.ReportFolder (Get-Date -Format 'yyyy-MM-dd')
    New-Item -ItemType Directory -Force $folder | Out-Null
    $files = [ordered]@{ 'missing' = $report.Missing; 'locked-out' = $report.LockedOut; 'not-signed-in' = $report.NotSignedIn; 'turned-off' = $report.TurnedOff }
    foreach ($name in $files.Keys) { @($files[$name]) | Export-Csv (Join-Path $folder "$name.csv") -NoTypeInformation -Encoding UTF8 }

    $scope = if ($Period) { " (periods matching '$Period')" } else { '' }
    Write-Host "Students on your rosters: $($report.StudentCount)$scope"
    Write-Host "  Missing an account:            $(@($report.Missing).Count)"
    Write-Host "  Locked out:                    $(@($report.LockedOut).Count)"
    Write-Host "  Not signed in for $($report.StaleDays)+ days:    $(@($report.NotSignedIn).Count)  (AD can lag ~14 days)"
    Write-Host "  Account turned off:            $(@($report.TurnedOff).Count)"
    Write-Host "  Accounts on no current roster: $($report.UnmatchedAccounts)"
    Write-Host "Saved to $folder (student names; keep it out of git)."
    if ($Detail) {
        foreach ($name in 'LockedOut', 'Missing', 'NotSignedIn', 'TurnedOff') {
            if (@($report.$name).Count) { Write-Host "`n$name"; ($report.$name | Format-Table -AutoSize | Out-String) | Write-Host }
        }
    }
    $report
}

# ---- Creating accounts (slice 5) -------------------------------------------------------------------------------

# Easy-to-type words for starting passwords. Two words and four digits: about 27 bits, and each is changed at first sign-in.
$script:PasswordWords = @(
    'Acorn', 'Amber', 'Anchor', 'Apple', 'Arrow', 'Aspen', 'Badge', 'Bagel', 'Basil', 'Beach', 'Berry', 'Bison', 'Blaze', 'Bloom',
    'Brick', 'Brook', 'Cabin', 'Cactus', 'Camel', 'Candle', 'Canoe', 'Cedar', 'Cherry', 'Cider', 'Cloud', 'Clover', 'Cobalt',
    'Comet', 'Coral', 'Cotton', 'Crane', 'Daisy', 'Delta', 'Denim', 'Dove', 'Dune', 'Eagle', 'Ember', 'Falcon', 'Fern', 'Finch',
    'Flame', 'Flint', 'Forest', 'Fossil', 'Frost', 'Galaxy', 'Garden', 'Gecko', 'Ginger', 'Glacier', 'Grape', 'Harbor', 'Hazel',
    'Heron', 'Honey', 'Jade', 'Jaguar', 'Jungle', 'Kayak', 'Kettle', 'Kiwi', 'Koala', 'Lemon', 'Lotus', 'Lunar', 'Mango', 'Maple',
    'Marble', 'Meadow', 'Melon', 'Mint', 'Moose', 'Mosaic', 'Nectar', 'Noodle', 'Nova', 'Nutmeg', 'Ocean', 'Olive', 'Orbit',
    'Otter', 'Panda', 'Pepper', 'Pebble', 'Penguin', 'Pickle', 'Pilot', 'Pine', 'Planet', 'Plum', 'Polar', 'Pony', 'Puzzle',
    'Quartz', 'Quail', 'Rabbit', 'Radar', 'Raven', 'Reef', 'River', 'Robin', 'Rocket', 'Saddle', 'Salmon', 'Sandal', 'Silver',
    'Sketch', 'Solar', 'Sparrow', 'Spruce', 'Summit', 'Sunny', 'Tiger', 'Timber', 'Topaz', 'Tulip', 'Turtle', 'Velvet', 'Violet',
    'Walnut', 'Willow', 'Zebra', 'Zephyr', 'Bamboo', 'Biscuit', 'Breeze', 'Canyon', 'Dolphin', 'Lantern', 'Pretzel'
)

function New-StartingPassword {
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $pick = {
            param([int]$Count)
            $bytes = New-Object byte[] 4
            $rng.GetBytes($bytes)
            [int]([BitConverter]::ToUInt32($bytes, 0) % [uint32]$Count)
        }
        $words = $script:PasswordWords
        '{0}-{1}-{2}' -f $words[(& $pick $words.Count)], $words[(& $pick $words.Count)], (1000 + (& $pick 9000))
    } finally { $rng.Dispose() }
}

# The security group for one period, e.g. "4-6(A) AP Computer Science Principles" ->
# Name "209 4-6(A) AP Computer Science Principles", Sam "209 4-6(A) APCSP" (kept within 20 characters).
function Get-PeriodGroup([string]$Period) {
    $code, $course = $Period -split ' ', 2
    $abbreviation = (@(([string]$course) -split '\s+' | ForEach-Object {
        $word = $_ -replace '[^A-Za-z]', ''
        if ($word -cmatch '^[A-Z]{2,}$') { $word } elseif ($word) { $word.Substring(0, 1).ToUpper() }
    }) -join '')
    $sam = "209 $code $abbreviation"
    $name = "209 $Period"
    [pscustomobject]@{
        Period = $Period
        Name   = $name.Substring(0, [Math]::Min(64, $name.Length))
        Sam    = $sam.Substring(0, [Math]::Min(20, $sam.Length))
    }
}

function Get-PlanId([string]$Text) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { (($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($Text)) | Select-Object -First 4 | ForEach-Object { $_.ToString('X2') }) -join '') }
    finally { $sha.Dispose() }
}

# What a sync would do, without doing it: accounts to create, existing accounts to tag, groups to make, and students skipped.
function New-AccountPlan {
    param(
        [Parameter(Mandatory)][object[]]$Students,
        [object[]]$Accounts = @(),
        [string[]]$ExistingGroups = @(),
        [string[]]$TakenUsernames = @(),
        [Parameter(Mandatory)][string]$Domain
    )
    $index = New-AccountIndex $Accounts
    $taken = @{}; foreach ($name in $TakenUsernames) { $taken[$name.ToLower()] = $true }
    $commonNames = @{}; foreach ($account in $Accounts) { $cn = [string](Get-Prop $account 'Name'); if ($cn) { $commonNames[$cn.ToLower()] = $true } }
    $existing = @{}; foreach ($group in $ExistingGroups) { $existing[$group.ToLower()] = $true }
    $claimed = @{}; $groups = @{}
    $create = @(); $link = @(); $skipped = @()

    foreach ($student in ($Students | Sort-Object Name)) {
        $periods = @(([string]$student.Periods) -split '; ' | Where-Object { $_ })
        $wanted = @($periods | ForEach-Object { Get-PeriodGroup $_ })
        foreach ($group in $wanted) { $groups[$group.Name] = $group }
        $description = '209: ' + ($periods -join '; ')
        $hits = @(Find-LabAccount $student $index)

        if ($hits.Count) {
            $account = $hits[0]
            if ($claimed[$account.SamAccountName]) {
                $skipped += [pscustomobject]@{ Student = $student.Name; Problem = "Matches the same account ($($account.SamAccountName)) as $($claimed[$account.SamAccountName])" }
                continue
            }
            $claimed[$account.SamAccountName] = $student.Name
            if (-not $account.Enabled) {
                $skipped += [pscustomobject]@{ Student = $student.Name; Problem = "Has an account ($($account.SamAccountName)), but it is turned off. Left as is." }
                continue
            }
            $have = @(Get-Prop $account 'Groups')
            $add = @($wanted | Where-Object { $have -notcontains $_.Name })
            $changes = @()
            if ([string](Get-Prop $account 'EmployeeID') -ne [string]$student.CanvasId) { $changes += 'Canvas ID' }
            if ([string](Get-Prop $account 'Description') -ne $description) { $changes += 'description' }
            if ($add.Count) { $changes += 'groups' }
            if ($changes.Count) {
                $link += [pscustomobject]@{
                    Account = $account.SamAccountName; Student = $student.Name; CanvasId = [string]$student.CanvasId
                    Description = $description; AddGroupSams = @($add | ForEach-Object Sam); Changes = $changes -join ', '
                }
            }
            continue
        }

        $loginId = ([string]$student.LoginId).ToLower()
        if ($loginId -notmatch '^[a-z0-9._-]+$') {
            $skipped += [pscustomobject]@{ Student = $student.Name; Problem = 'Canvas login_id is missing or has characters a username cannot have' }
            continue
        }
        # Windows usernames hold at most 20 characters; the slip shows the exact username to type.
        $username = $loginId.Substring(0, [Math]::Min(20, $loginId.Length))
        if ($taken[$username]) {
            $skipped += [pscustomobject]@{ Student = $student.Name; Problem = "Username $username is already used by an account outside the Students OU" }
            continue
        }
        $cn = [string]$student.Name
        if ($commonNames[$cn.ToLower()]) { $cn = "$($student.Name) ($username)" }
        $commonNames[$cn.ToLower()] = $true
        $create += [pscustomobject]@{
            Username = $username; Upn = "$loginId@$Domain"; Name = $cn; DisplayName = $student.Name
            GivenName = $student.GivenName; Surname = $student.Surname; CanvasId = [string]$student.CanvasId
            Description = $description; GroupSams = @($wanted | ForEach-Object Sam); Periods = $student.Periods
        }
    }

    $newGroups = @($groups.Values | Where-Object { -not $existing[$_.Name.ToLower()] } | Sort-Object Name)
    $canonical = @(
        $create | ForEach-Object { "C|$($_.Username)|$($_.Upn)|$($_.Name)|$($_.CanvasId)|$($_.Description)|$($_.GroupSams -join ',')" }
        $link | ForEach-Object { "L|$($_.Account)|$($_.CanvasId)|$($_.Description)|$($_.AddGroupSams -join ',')" }
        $newGroups | ForEach-Object { "G|$($_.Name)|$($_.Sam)" }
        $skipped | ForEach-Object { "S|$($_.Student)|$($_.Problem)" }
    ) -join "`n"

    [pscustomobject]@{
        Id        = Get-PlanId $canonical
        Create    = $create
        Link      = $link
        NewGroups = $newGroups
        AllGroups = @($groups.Values | Sort-Object Name)
        Skipped   = $skipped
    }
}

# One printable page of slips. Names and passwords are HTML-encoded. The file holds passwords: print it, then delete it.
function Format-Slips {
    param([Parameter(Mandatory)][object[]]$Rows, [string]$Title = 'Lab sign-in slips', [switch]$KeepOrder)
    $encode = { param($text) [Net.WebUtility]::HtmlEncode([string]$text) }
    $ordered = if ($KeepOrder) { $Rows } else { $Rows | Sort-Object @{ e = { Get-PeriodNumber $_.Periods } }, Periods, DisplayName }
    $slips = foreach ($row in $ordered) {
        @"
<section class="slip">
  <h2>$(& $encode $row.DisplayName)</h2>
  <p class="period">$(& $encode $row.Periods)</p>
  <dl>
    <dt>Username</dt><dd><code>$(& $encode $row.Username)</code></dd>
    <dt>Starting password</dt><dd><code>$(& $encode $row.Password)</code></dd>
  </dl>
  <p>Sign in to a lab computer with these. You will choose your own password the first time.</p>
</section>
"@
    }
    @"
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>$(& $encode $Title)</title>
<style>
  body { font-family: Arial, sans-serif; color: #000; background: #fff; margin: 1rem; }
  h1 { font-size: 1.2rem; }
  .slips { display: grid; grid-template-columns: 1fr 1fr; gap: 0; }
  .slip { border: 2px dashed #000; padding: 0.8rem 1rem; break-inside: avoid; }
  .slip h2 { font-size: 1.2rem; margin: 0 0 0.2rem; }
  .period { margin: 0 0 0.5rem; }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 0.2rem 0.8rem; margin: 0 0 0.5rem; }
  dt { font-weight: bold; }
  dd { margin: 0; }
  code { font-family: Consolas, "Courier New", monospace; font-size: 1.25rem; }
  @media print { h1 { display: none; } body { margin: 0; } }
</style>
</head>
<body>
<h1>$(& $encode $Title): print, cut along the dashed lines, hand out, then delete this file.</h1>
<div class="slips">
$($slips -join "`n")
</div>
</body>
</html>
"@
}

# Reads slips back out of the HTML files Format-Slips wrote (name, periods, username, password).
function Read-Slips([string]$Html) {
    $pattern = '(?s)<section class="slip">\s*<h2>(.*?)</h2>\s*<p class="period">(.*?)</p>\s*<dl>\s*<dt>Username</dt><dd><code>(.*?)</code></dd>\s*<dt>Starting password</dt><dd><code>(.*?)</code></dd>'
    foreach ($match in [regex]::Matches($Html, $pattern)) {
        [pscustomobject]@{
            DisplayName = [Net.WebUtility]::HtmlDecode($match.Groups[1].Value)
            Periods     = [Net.WebUtility]::HtmlDecode($match.Groups[2].Value)
            Username    = [Net.WebUtility]::HtmlDecode($match.Groups[3].Value)
            Password    = [Net.WebUtility]::HtmlDecode($match.Groups[4].Value)
        }
    }
}

# Merges slip files into one page. Files are given oldest first; if a username is in two files (a later reset), the newest wins.
function Merge-Slips {
    param([Parameter(Mandatory)][string[]]$HtmlFiles, [string]$Title = 'Lab sign-in slips', [object[]]$Students = @())
    $latest = @{}
    foreach ($html in $HtmlFiles) { foreach ($slip in (Read-Slips $html)) { $latest[$slip.Username.ToLower()] = $slip } }
    # Sort by period (in number order: 1-3, 4-6, 10-12, ...), then last name A to Z, then first name.
    # Last names come from the roster, matched by username; without a match, the last word of the name is used.
    $byUsername = @{}
    foreach ($student in $Students) { if ($student.LoginId) { $byUsername[(Get-ExpectedUsername $student.LoginId)] = $student } }
    $keyed = foreach ($slip in $latest.Values) {
        $student = $byUsername[$slip.Username.ToLower()]
        $words = @(([string]$slip.DisplayName) -split '\s+' | Where-Object { $_ })
        $surname = if ($student) { [string]$student.Surname } elseif ($words.Count) { $words[-1] } else { '' }
        $given = if ($student) { [string]$student.GivenName } elseif ($words.Count) { $words[0] } else { '' }
        $periods = if ($student) { $student.Periods } else { $slip.Periods }
        [pscustomobject]@{ Slip = $slip; Number = (Get-PeriodNumber $periods); Surname = $surname; Given = $given }
    }
    $rows = @($keyed | Sort-Object Number, Surname, Given | ForEach-Object Slip)
    Format-Slips -Rows $rows -Title $Title -KeepOrder
}

# The number a period list starts at, so 1-3 sorts before 4-6 before 10-12 (a student in two periods goes in their first).
function Get-PeriodNumber([string]$Periods) {
    $numbers = @(([string]$Periods -split ';') | ForEach-Object { if ($_.Trim() -match '^(\d+)') { [int]$Matches[1] } })
    if ($numbers.Count) { ($numbers | Measure-Object -Minimum).Minimum } else { 999 }
}

function Export-SlipsPdf {
    <#
    .SYNOPSIS
    Puts every slip in the slips folder into one PDF, sorted by period and name. Changes nothing on the server.
    .DESCRIPTION
    The PDF holds passwords. It stays in the report folder, outside the repo: print it, hand out the slips, then delete the PDF
    and the slip files. If a username is in more than one file (a later reset), only the newest slip is used.
    #>
    param([string]$ConfigPath)
    $config = if ($ConfigPath) { Import-209Config $ConfigPath } else { Import-209Config }
    $folder = Join-Path $config.ReportFolder 'slips'
    $files = @(Get-ChildItem $folder -Filter '*-slips-*.html' -ErrorAction SilentlyContinue | Sort-Object Name)
    if (-not $files.Count) { Write-Host "No slip files in $folder."; return }
    $edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $edge) { throw 'Microsoft Edge was not found; it makes the PDF.' }

    $stamp = Get-Date -Format 'yyyy-MM-dd-HHmm'
    # Last names come from the Canvas roster (read-only). If Canvas can't be reached, names are sorted by their last word.
    $students = @()
    try { $students = @(Join-Students (Get-CanvasRoster $config)) } catch { Write-Warning "Could not read the Canvas roster ($($_.Exception.Message)); sorting by the last word of each name." }
    $html = Merge-Slips -HtmlFiles @($files | ForEach-Object { [IO.File]::ReadAllText($_.FullName) }) -Title "Lab sign-in slips $stamp" -Students $students
    $count = @(Read-Slips $html).Count
    $page = Join-Path $folder "all-$stamp.html"
    $pdf = Join-Path $folder "all-slips-$stamp.pdf"
    $profile = Join-Path ([IO.Path]::GetTempPath()) "209-edge-$stamp"
    try {
        [IO.File]::WriteAllText($page, $html, (New-Object Text.UTF8Encoding $false))
        $uri = ([Uri]$page).AbsoluteUri
        & $edge --headless=new --disable-gpu --no-first-run "--user-data-dir=$profile" --no-pdf-header-footer "--print-to-pdf=$pdf" $uri 2>$null | Out-Null
        $deadline = (Get-Date).AddSeconds(30)
        while (-not (Test-Path $pdf) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 300 }
    } finally {
        Remove-Item $page -Force -ErrorAction SilentlyContinue
        Remove-Item $profile -Recurse -Force -ErrorAction SilentlyContinue
    }
    if (-not (Test-Path $pdf)) { throw 'Edge did not make the PDF.' }
    Write-Host "$count slips from $($files.Count) files are in one PDF: $pdf"
    Write-Host 'It holds passwords: print it, hand out the slips, then delete the PDF and the slip files.'
    Get-Item $pdf
}

function Get-LabGroups {
    param([Parameter(Mandatory)][hashtable]$Config)
    @(Invoke-Command -ComputerName $Config.ComputerName -ArgumentList $Config.StudentsOU -ScriptBlock {
        param($ou)
        Get-ADGroup -Filter * -SearchBase $ou | Select-Object -ExpandProperty Name
    })
}

# Usernames already used by any object outside the Students OU (inside it, matching handles them).
function Get-TakenUsernames {
    param([Parameter(Mandatory)][hashtable]$Config, [string[]]$Usernames)
    $safe = @($Usernames | Where-Object { $_ -match '^[a-z0-9._-]+$' })
    if (-not $safe.Count) { return @() }
    @(Invoke-Command -ComputerName $Config.ComputerName -ArgumentList $Config.StudentsOU, $safe -ScriptBlock {
        param($ou, $names)
        foreach ($name in $names) {
            Get-ADObject -LDAPFilter "(sAMAccountName=$name)" | Where-Object { $_.DistinguishedName -notlike "*,$ou" } | ForEach-Object { $name }
        }
    })
}

function Get-DomainFromOU([string]$OU) { (@($OU -split ',' | Where-Object { $_ -like 'DC=*' } | ForEach-Object { $_.Substring(3) }) -join '.') }

function Show-AccountPlan {
    param([Parameter(Mandatory)]$Plan, [string]$Period)
    $scope = if ($Period) { " for periods matching '$Period'" } else { ' for all your periods' }
    Write-Host "PREVIEW$scope. Nothing has changed yet. Plan $($Plan.Id)."
    Write-Host ''
    Write-Host "Create $(@($Plan.Create).Count) accounts (each gets a unique starting password, printed on slips, changed at first sign-in):"
    if (@($Plan.Create).Count) { ($Plan.Create | Select-Object DisplayName, Username, Periods | Format-Table -AutoSize | Out-String -Width 220) | Write-Host }
    Write-Host "Tag $(@($Plan.Link).Count) existing accounts (record Canvas ID, description, period groups; username and password unchanged):"
    if (@($Plan.Link).Count) { ($Plan.Link | Select-Object Student, Account, Changes | Format-Table -AutoSize | Out-String -Width 220) | Write-Host }
    Write-Host "Create $(@($Plan.NewGroups).Count) period groups in the Students OU:"
    if (@($Plan.NewGroups).Count) { ($Plan.NewGroups | Select-Object Name | Format-Table -HideTableHeaders | Out-String) | Write-Host }
    Write-Host "Skip $(@($Plan.Skipped).Count) students:"
    if (@($Plan.Skipped).Count) { ($Plan.Skipped | Format-Table -AutoSize -Wrap | Out-String -Width 220) | Write-Host }
}

function Sync-LabAccounts {
    <#
    .SYNOPSIS
    Creates lab accounts for students on your Canvas rosters who don't have one, and tags existing ones with their periods.
    .DESCRIPTION
    Without -Apply it only shows a preview and a plan ID. With -Apply <plan ID> it rebuilds the plan from fresh data and runs it
    only if it is exactly the plan you previewed; if anything changed, it does nothing and shows the new preview.
    Slips (with starting passwords) and a log (without them) go to the report folder, outside the repo.
    .EXAMPLE
    Sync-LabAccounts -Period '4-6(A)'
    .EXAMPLE
    Sync-LabAccounts -Period '4-6(A)' -Apply 1A2B3C4D
    #>
    param([string]$Period, [string]$Apply, [string]$ConfigPath)
    $config = if ($ConfigPath) { Import-209Config $ConfigPath } else { Import-209Config }
    $students = @(Join-Students (Get-CanvasRoster $config))
    if ($Period) { $students = @($students | Where-Object { $_.Periods -like "*$Period*" }) }
    if (-not $students.Count) { Write-Host "No students on your rosters match '$Period'."; return }
    $accounts = @(Get-LabAccounts $config)
    $candidates = @($students | ForEach-Object { $id = ([string]$_.LoginId).ToLower(); $id.Substring(0, [Math]::Min(20, $id.Length)) })
    $plan = New-AccountPlan -Students $students -Accounts $accounts -ExistingGroups (Get-LabGroups $config) `
        -TakenUsernames (Get-TakenUsernames $config $candidates) -Domain (Get-DomainFromOU $config.StudentsOU)

    $periodArg = if ($Period) { " -Period '$Period'" } else { '' }
    if (-not $Apply) {
        Show-AccountPlan $plan $Period
        if (@($plan.Create).Count + @($plan.Link).Count + @($plan.NewGroups).Count -eq 0) { Write-Host 'Nothing to do.'; return $plan }
        Write-Host "To run exactly this plan: Sync-LabAccounts$periodArg -Apply $($plan.Id)"
        return $plan
    }
    if ($Apply -ne $plan.Id) {
        Write-Warning "Plan $Apply no longer matches the roster or the accounts, so nothing was changed. Here is the new preview."
        Show-AccountPlan $plan $Period
        Write-Host "To run this new plan: Sync-LabAccounts$periodArg -Apply $($plan.Id)"
        return
    }

    $passwords = @{}
    $creates = @($plan.Create | ForEach-Object {
        $passwords[$_.Username] = New-StartingPassword
        $_ | Select-Object *, @{ n = 'Password'; e = { $passwords[$_.Username] } }
    })
    $results = @(Invoke-Command -ComputerName $config.ComputerName -ArgumentList $config.StudentsOU, $creates, @($plan.Link), @($plan.NewGroups) -ScriptBlock {
        param($ou, $creates, $links, $groups)
        $ErrorActionPreference = 'Stop'
        function Out-Result($kind, $target, $ok, $message) { [pscustomobject]@{ Kind = $kind; Target = $target; Ok = $ok; Message = $message } }
        foreach ($group in $groups) {
            try {
                if (-not (Get-ADGroup -Filter "Name -eq '$($group.Name)'" -SearchBase $ou)) {
                    New-ADGroup -Name $group.Name -SamAccountName $group.Sam -GroupScope Global -GroupCategory Security -Path $ou -Description "209: students in $($group.Period)"
                }
                Out-Result 'group' $group.Name $true ''
            } catch { Out-Result 'group' $group.Name $false $_.Exception.Message }
        }
        foreach ($c in $creates) {
            try {
                $params = @{
                    Name = $c.Name; SamAccountName = $c.Username; UserPrincipalName = $c.Upn; DisplayName = $c.DisplayName
                    Description = $c.Description; EmployeeID = $c.CanvasId; Path = $ou; Enabled = $true; ChangePasswordAtLogon = $true
                    AccountPassword = (ConvertTo-SecureString $c.Password -AsPlainText -Force)
                }
                if ($c.GivenName) { $params.GivenName = $c.GivenName }
                if ($c.Surname) { $params.Surname = $c.Surname }
                New-ADUser @params
                foreach ($sam in $c.GroupSams) { Add-ADGroupMember -Identity $sam -Members $c.Username }
                Out-Result 'create' $c.Username $true ''
            } catch { Out-Result 'create' $c.Username $false $_.Exception.Message }
        }
        foreach ($l in $links) {
            try {
                $user = Get-ADUser -Identity $l.Account
                if ($user.DistinguishedName -notlike "*,$ou") { throw "$($l.Account) is not in the Students OU; not changed." }
                Set-ADUser -Identity $user -EmployeeID $l.CanvasId -Description $l.Description
                foreach ($sam in $l.AddGroupSams) { Add-ADGroupMember -Identity $sam -Members $user }
                Out-Result 'tag' $l.Account $true ''
            } catch { Out-Result 'tag' $l.Account $false $_.Exception.Message }
        }
    } | Select-Object Kind, Target, Ok, Message)

    $stamp = Get-Date -Format 'yyyy-MM-dd-HHmm'
    $label = if ($Period) { '-' + ($Period -replace '[^A-Za-z0-9-]', '') } else { '' }
    $logFolder = Join-Path $config.ReportFolder 'log'
    $slipFolder = Join-Path $config.ReportFolder 'slips'
    New-Item -ItemType Directory -Force $logFolder, $slipFolder | Out-Null
    $results | Export-Csv (Join-Path $logFolder "$stamp-sync$label.csv") -NoTypeInformation -Encoding UTF8

    $made = @{}; $results | Where-Object { $_.Kind -eq 'create' -and $_.Ok } | ForEach-Object { $made[$_.Target] = $true }
    $slipRows = @($creates | Where-Object { $made[$_.Username] })
    if ($slipRows.Count) {
        $slipFile = Join-Path $slipFolder "$stamp-slips$label.html"
        Format-Slips -Rows $slipRows -Title "Lab sign-in slips $stamp$label" | Set-Content $slipFile -Encoding UTF8
    }
    $failed = @($results | Where-Object { -not $_.Ok })
    Write-Host "Done. Created $(@($results | Where-Object { $_.Kind -eq 'create' -and $_.Ok }).Count) accounts, tagged $(@($results | Where-Object { $_.Kind -eq 'tag' -and $_.Ok }).Count), groups ready $(@($results | Where-Object { $_.Kind -eq 'group' -and $_.Ok }).Count). Failed: $($failed.Count)."
    if ($failed.Count) { ($failed | Format-Table -AutoSize -Wrap | Out-String -Width 220) | Write-Host }
    if ($slipRows.Count) { Write-Host "Slips: $slipFile  (holds passwords: print, hand out, then delete it)" }
    Write-Host "Log: $(Join-Path $logFolder "$stamp-sync$label.csv")"
    $results
}

# ---- Password resets (slice 6) ---------------------------------------------------------------------------------

# Picks students by period text, and/or one student by exact Canvas login_id, Canvas ID or full name. Needs at least one,
# so a reset can never run on the whole roster by accident.
function Select-Students {
    param([Parameter(Mandatory)][object[]]$Students, [string]$Period, [string]$Student)
    if (-not $Period -and -not $Student) { throw 'Say which students: -Period or -Student (a reset never runs on the whole roster).' }
    $picked = @($Students)
    if ($Period) { $picked = @($picked | Where-Object { $_.Periods -like "*$Period*" }) }
    if ($Student) {
        $key = ConvertTo-MatchKey $Student
        $picked = @($picked | Where-Object { (ConvertTo-MatchKey $_.LoginId) -eq $key -or [string]$_.CanvasId -eq $Student.Trim() -or (ConvertTo-MatchKey $_.Name) -eq $key })
    }
    $picked
}

# What a reset would do, without doing it: which accounts get a new password, and which students are skipped.
function New-ResetPlan {
    param([Parameter(Mandatory)][object[]]$Students, [object[]]$Accounts = @())
    $index = New-AccountIndex $Accounts
    $targets = @(); $skipped = @(); $claimed = @{}
    foreach ($student in ($Students | Sort-Object Name)) {
        $hits = @(Find-LabAccount $student $index)
        if (-not $hits.Count) { $skipped += [pscustomobject]@{ Student = $student.Name; Problem = 'Has no account yet. Run Sync-LabAccounts first.' }; continue }
        $account = $hits[0]
        if ($claimed[$account.SamAccountName]) { $skipped += [pscustomobject]@{ Student = $student.Name; Problem = "Matches the same account ($($account.SamAccountName)) as $($claimed[$account.SamAccountName])" }; continue }
        $claimed[$account.SamAccountName] = $student.Name
        if (-not $account.Enabled) { $skipped += [pscustomobject]@{ Student = $student.Name; Problem = "Account $($account.SamAccountName) is turned off. Left as is." }; continue }
        $targets += [pscustomobject]@{
            Account = $account.SamAccountName; Student = $student.Name; Periods = $student.Periods
            LockedOut = [bool](Get-Prop $account 'LockedOut')
        }
    }
    $canonical = @(
        $targets | ForEach-Object { "R|$($_.Account)|$($_.LockedOut)" }
        $skipped | ForEach-Object { "S|$($_.Student)|$($_.Problem)" }
    ) -join "`n"
    [pscustomobject]@{ Id = Get-PlanId $canonical; Targets = $targets; Skipped = $skipped }
}

function Show-ResetPlan {
    param([Parameter(Mandatory)]$Plan, [string]$Scope)
    Write-Host "PREVIEW of a password reset for $Scope. Nothing has changed yet. Plan $($Plan.Id)."
    Write-Host ''
    Write-Host "Give $(@($Plan.Targets).Count) accounts a new unique starting password (must be changed at first sign-in; locked accounts are unlocked):"
    if (@($Plan.Targets).Count) { ($Plan.Targets | Select-Object Student, @{ n = 'Username'; e = { $_.Account } }, @{ n = 'Locked now'; e = { if ($_.LockedOut) { 'yes' } else { '' } } } | Format-Table -AutoSize | Out-String -Width 220) | Write-Host }
    Write-Host "Skip $(@($Plan.Skipped).Count) students:"
    if (@($Plan.Skipped).Count) { ($Plan.Skipped | Format-Table -AutoSize -Wrap | Out-String -Width 220) | Write-Host }
    Write-Host 'A student signed in right now stays signed in; the new password applies the next time they sign in.'
}

function Reset-LabPasswords {
    <#
    .SYNOPSIS
    Gives one student, or a whole period, a new unique starting password.
    .DESCRIPTION
    Without -Apply it only shows a preview and a plan ID. With -Apply <plan ID> it rebuilds the plan from fresh data and runs
    it only if it is exactly the plan you previewed. The student must change the password at first sign-in. Slips (with the
    passwords) and a log (without them) go to the report folder, outside the repo. Accounts are never turned on, off or deleted.
    .EXAMPLE
    Reset-LabPasswords -Student aabla29035
    .EXAMPLE
    Reset-LabPasswords -Period '4-6(A)' -Apply 1A2B3C4D
    #>
    param([string]$Period, [string]$Student, [string]$Apply, [string]$ConfigPath)
    $config = if ($ConfigPath) { Import-209Config $ConfigPath } else { Import-209Config }
    $picked = @(Select-Students -Students @(Join-Students (Get-CanvasRoster $config)) -Period $Period -Student $Student)
    $scope = (@(if ($Period) { "period '$Period'" }; if ($Student) { "student '$Student'" }) -join ' and ')
    if (-not $picked.Count) { Write-Host "No students on your rosters match $scope."; return }
    $plan = New-ResetPlan -Students $picked -Accounts @(Get-LabAccounts $config)
    $argText = (@(if ($Period) { "-Period '$Period'" }; if ($Student) { "-Student '$Student'" }) -join ' ')

    if (-not $Apply) {
        Show-ResetPlan $plan $scope
        if (@($plan.Targets).Count) { Write-Host "To run exactly this plan: Reset-LabPasswords $argText -Apply $($plan.Id)" }
        return $plan
    }
    if ($Apply -ne $plan.Id) {
        Write-Warning "Plan $Apply no longer matches the roster or the accounts, so nothing was changed. Here is the new preview."
        Show-ResetPlan $plan $scope
        if (@($plan.Targets).Count) { Write-Host "To run this new plan: Reset-LabPasswords $argText -Apply $($plan.Id)" }
        return
    }

    $passwords = @{}
    $resets = @($plan.Targets | ForEach-Object {
        $passwords[$_.Account] = New-StartingPassword
        $_ | Select-Object *, @{ n = 'Password'; e = { $passwords[$_.Account] } }
    })
    $results = @(Invoke-Command -ComputerName $config.ComputerName -ArgumentList $config.StudentsOU, $resets -ScriptBlock {
        param($ou, $resets)
        $ErrorActionPreference = 'Stop'
        foreach ($r in $resets) {
            try {
                $user = Get-ADUser -Identity $r.Account
                if ($user.DistinguishedName -notlike "*,$ou") { throw "$($r.Account) is not in the Students OU; not changed." }
                Set-ADAccountPassword -Identity $user -Reset -NewPassword (ConvertTo-SecureString $r.Password -AsPlainText -Force)
                Set-ADUser -Identity $user -ChangePasswordAtLogon $true
                Unlock-ADAccount -Identity $user
                [pscustomobject]@{ Kind = 'reset'; Target = $r.Account; Ok = $true; Message = '' }
            } catch { [pscustomobject]@{ Kind = 'reset'; Target = $r.Account; Ok = $false; Message = $_.Exception.Message } }
        }
    } | Select-Object Kind, Target, Ok, Message)

    $stamp = Get-Date -Format 'yyyy-MM-dd-HHmm'
    $label = '-reset-' + ((@($Period, $Student) | Where-Object { $_ }) -join '-' -replace '[^A-Za-z0-9-]', '')
    $logFolder = Join-Path $config.ReportFolder 'log'
    $slipFolder = Join-Path $config.ReportFolder 'slips'
    New-Item -ItemType Directory -Force $logFolder, $slipFolder | Out-Null
    $logFile = Join-Path $logFolder "$stamp$label.csv"
    $results | Export-Csv $logFile -NoTypeInformation -Encoding UTF8

    $done = @{}; $results | Where-Object Ok | ForEach-Object { $done[$_.Target] = $true }
    $slipRows = @($resets | Where-Object { $done[$_.Account] } | ForEach-Object {
        [pscustomobject]@{ DisplayName = $_.Student; Periods = $_.Periods; Username = $_.Account; Password = $_.Password }
    })
    if ($slipRows.Count) {
        $slipFile = Join-Path $slipFolder "$stamp-slips$label.html"
        Format-Slips -Rows $slipRows -Title "Password reset slips $stamp" | Set-Content $slipFile -Encoding UTF8
    }
    $failed = @($results | Where-Object { -not $_.Ok })
    Write-Host "Done. Reset $($slipRows.Count) passwords. Failed: $($failed.Count)."
    if ($failed.Count) { ($failed | Format-Table -AutoSize -Wrap | Out-String -Width 220) | Write-Host }
    if ($slipRows.Count) { Write-Host "Slips: $slipFile  (holds passwords: print, hand out, then delete it)" }
    Write-Host "Log: $logFile"
    $results
}

# ---- Older accounts to login_id usernames (#260) ---------------------------------------------------------------

# The username a student should have under ADR 0002: the Canvas login_id, lowercased, cut to Windows' 20 characters.
function Get-ExpectedUsername([string]$LoginId) {
    $id = $LoginId.ToLower()
    $id.Substring(0, [Math]::Min(20, $id.Length))
}

# Which existing accounts don't have their student's login_id username yet, and what they'd be renamed to.
function New-UsernamePlan {
    param(
        [Parameter(Mandatory)][object[]]$Students,
        [object[]]$Accounts = @(),
        [string[]]$TakenUsernames = @(),
        [Parameter(Mandatory)][string]$Domain
    )
    $index = New-AccountIndex $Accounts
    $taken = @{}; foreach ($name in $TakenUsernames) { $taken[$name.ToLower()] = $true }
    $targets = @(); $skipped = @(); $claimed = @{}
    foreach ($student in ($Students | Sort-Object Name)) {
        $hits = @(Find-LabAccount $student $index)
        if (-not $hits.Count) { continue }    # no account yet: Sync-LabAccounts creates it with the right name
        $account = $hits[0]
        if ($claimed[$account.SamAccountName]) { continue }
        $claimed[$account.SamAccountName] = $true
        $loginId = ([string]$student.LoginId).ToLower()
        if ($loginId -notmatch '^[a-z0-9._-]+$') { $skipped += [pscustomobject]@{ Student = $student.Name; Problem = 'Canvas login_id is missing or has characters a username cannot have' }; continue }
        $expected = Get-ExpectedUsername $loginId
        $upn = "$loginId@$Domain"
        if ($account.SamAccountName -ceq $expected -and [string](Get-Prop $account 'UserPrincipalName') -eq $upn) { continue }
        if (-not $account.Enabled) { $skipped += [pscustomobject]@{ Student = $student.Name; Problem = "Account $($account.SamAccountName) is turned off. Left as is." }; continue }
        $holder = $index.ByUsername[(ConvertTo-MatchKey $expected)]
        if (($holder -and $holder.SamAccountName -ne $account.SamAccountName) -or $taken[$expected]) {
            $skipped += [pscustomobject]@{ Student = $student.Name; Problem = "Username $expected is already used by another account" }
            continue
        }
        $last = Get-Prop $account 'LastLogonDate'
        $targets += [pscustomobject]@{
            Account = $account.SamAccountName; NewUsername = $expected; NewUpn = $upn
            Student = $student.Name; Periods = $student.Periods
            LastSignIn = if ($last) { ([datetime]$last).ToString('yyyy-MM-dd') } else { 'never' }
        }
    }
    $canonical = @(
        $targets | ForEach-Object { "U|$($_.Account)|$($_.NewUsername)|$($_.NewUpn)" }
        $skipped | ForEach-Object { "S|$($_.Student)|$($_.Problem)" }
    ) -join "`n"
    [pscustomobject]@{ Id = Get-PlanId $canonical; Targets = $targets; Skipped = $skipped }
}

function Show-UsernamePlan {
    param([Parameter(Mandatory)]$Plan, [string]$Scope)
    Write-Host "PREVIEW of moving older accounts to login_id usernames$Scope. Nothing has changed yet. Plan $($Plan.Id)."
    Write-Host ''
    Write-Host "Rename $(@($Plan.Targets).Count) accounts and give each a new unique starting password (changed at first sign-in). Same account: files, groups and Canvas ID stay."
    if (@($Plan.Targets).Count) { ($Plan.Targets | Select-Object Student, @{ n = 'Old username'; e = { $_.Account } }, @{ n = 'New username'; e = { $_.NewUsername } }, @{ n = 'Last sign-in (AD, can lag ~14 days)'; e = { $_.LastSignIn } } | Format-Table -AutoSize | Out-String -Width 220) | Write-Host }
    Write-Host "Skip $(@($Plan.Skipped).Count) students:"
    if (@($Plan.Skipped).Count) { ($Plan.Skipped | Format-Table -AutoSize -Wrap | Out-String -Width 220) | Write-Host }
    Write-Host 'Anyone signed in right now stays signed in; the new username and password apply the next time they sign in.'
}

function Update-LabUsernames {
    <#
    .SYNOPSIS
    Moves older student accounts (made before 209) to the Canvas login_id username, with a new starting password on a slip.
    .DESCRIPTION
    Without -Apply it only shows a preview and a plan ID. With -Apply <plan ID> it rebuilds the plan from fresh data and runs
    it only if it is exactly the plan you previewed. It renames the account (same account, so files and groups stay), sets a
    new unique starting password that must be changed at first sign-in, and writes slips and a log to the report folder.
    .EXAMPLE
    Update-LabUsernames
    .EXAMPLE
    Update-LabUsernames -Apply 1A2B3C4D
    #>
    param([string]$Period, [string]$Student, [string]$Apply, [string]$ConfigPath)
    $config = if ($ConfigPath) { Import-209Config $ConfigPath } else { Import-209Config }
    $students = @(Join-Students (Get-CanvasRoster $config))
    if ($Period -or $Student) { $students = @(Select-Students -Students $students -Period $Period -Student $Student) }
    $accounts = @(Get-LabAccounts $config)
    $candidates = @($students | Where-Object { $_.LoginId } | ForEach-Object { Get-ExpectedUsername $_.LoginId })
    $plan = New-UsernamePlan -Students $students -Accounts $accounts -TakenUsernames (Get-TakenUsernames $config $candidates) -Domain (Get-DomainFromOU $config.StudentsOU)
    $scope = (@(if ($Period) { " for period '$Period'" }; if ($Student) { " for student '$Student'" }) -join '')
    $argText = (@(if ($Period) { "-Period '$Period'" }; if ($Student) { "-Student '$Student'" }) -join ' ')
    $command = ("Update-LabUsernames $argText".Trim())

    if (-not $Apply) {
        Show-UsernamePlan $plan $scope
        if (@($plan.Targets).Count) { Write-Host "To run exactly this plan: $command -Apply $($plan.Id)" } else { Write-Host 'Nothing to do.' }
        return $plan
    }
    if ($Apply -ne $plan.Id) {
        Write-Warning "Plan $Apply no longer matches the roster or the accounts, so nothing was changed. Here is the new preview."
        Show-UsernamePlan $plan $scope
        if (@($plan.Targets).Count) { Write-Host "To run this new plan: $command -Apply $($plan.Id)" }
        return
    }

    $passwords = @{}
    $moves = @($plan.Targets | ForEach-Object {
        $passwords[$_.Account] = New-StartingPassword
        $_ | Select-Object *, @{ n = 'Password'; e = { $passwords[$_.Account] } }
    })
    $results = @(Invoke-Command -ComputerName $config.ComputerName -ArgumentList $config.StudentsOU, $moves -ScriptBlock {
        param($ou, $moves)
        $ErrorActionPreference = 'Stop'
        foreach ($m in $moves) {
            $renamed = $false
            try {
                $user = Get-ADUser -Identity $m.Account
                if ($user.DistinguishedName -notlike "*,$ou") { throw "$($m.Account) is not in the Students OU; not changed." }
                Set-ADUser -Identity $user -SamAccountName $m.NewUsername -UserPrincipalName $m.NewUpn
                $renamed = $true
                Set-ADAccountPassword -Identity $user -Reset -NewPassword (ConvertTo-SecureString $m.Password -AsPlainText -Force)
                Set-ADUser -Identity $user -ChangePasswordAtLogon $true
                Unlock-ADAccount -Identity $user
                [pscustomobject]@{ Kind = 'rename'; Target = "$($m.Account) -> $($m.NewUsername)"; Ok = $true; Message = '' }
            } catch {
                $note = if ($renamed) { "Renamed to $($m.NewUsername), but the password was NOT reset (old password still works): " } else { 'Not renamed: ' }
                [pscustomobject]@{ Kind = 'rename'; Target = "$($m.Account) -> $($m.NewUsername)"; Ok = $false; Message = $note + $_.Exception.Message }
            }
        }
    } | Select-Object Kind, Target, Ok, Message)

    $stamp = Get-Date -Format 'yyyy-MM-dd-HHmm'
    $logFolder = Join-Path $config.ReportFolder 'log'
    $slipFolder = Join-Path $config.ReportFolder 'slips'
    New-Item -ItemType Directory -Force $logFolder, $slipFolder | Out-Null
    $logFile = Join-Path $logFolder "$stamp-usernames.csv"
    $results | Export-Csv $logFile -NoTypeInformation -Encoding UTF8

    $done = @{}; $results | Where-Object Ok | ForEach-Object { $done[($_.Target -split ' -> ')[0]] = $true }
    $slipRows = @($moves | Where-Object { $done[$_.Account] } | ForEach-Object {
        [pscustomobject]@{ DisplayName = $_.Student; Periods = $_.Periods; Username = $_.NewUsername; Password = $_.Password }
    })
    if ($slipRows.Count) {
        $slipFile = Join-Path $slipFolder "$stamp-slips-new-usernames.html"
        Format-Slips -Rows $slipRows -Title "New username slips $stamp" | Set-Content $slipFile -Encoding UTF8
    }
    $failed = @($results | Where-Object { -not $_.Ok })
    Write-Host "Done. Moved $($slipRows.Count) accounts to login_id usernames. Failed: $($failed.Count)."
    if ($failed.Count) { ($failed | Format-Table -AutoSize -Wrap | Out-String -Width 220) | Write-Host }
    if ($slipRows.Count) { Write-Host "Slips: $slipFile  (holds passwords: print, hand out, then delete it)" }
    Write-Host "Log: $logFile"
    $results
}

function Test-TcpPort([string]$Computer, [int]$Port, [int]$TimeoutMs = 800) {
    $client = New-Object Net.Sockets.TcpClient
    try {
        $pending = $client.BeginConnect($Computer, $Port, $null, $null)
        $pending.AsyncWaitHandle.WaitOne($TimeoutMs) -and $client.Connected
    } catch { $false } finally { $client.Close() }
}

# Turns what was found on one lab PC into a plain-English answer.
function Get-AccessVerdict {
    param([bool]$Rpc, [bool]$WinRM, [bool]$Smb, [bool]$CanRun)
    if ($WinRM -and $CanRun) { return 'Can run commands' }
    if ($WinRM) { return 'Remoting is open but your account was refused' }
    if ($Rpc -or $Smb) { return 'On, but remote management is blocked or your account is refused' }
    'Off, or its firewall blocks everything'
}

function Test-LabPcAccess {
    <#
    .SYNOPSIS
    Read-only check of whether your account can run commands on the lab PCs (needed for pop-up messages and the testing account).
    #>
    param([string[]]$ComputerName, [string]$ConfigPath)
    $config = if ($ConfigPath) { Import-209Config $ConfigPath } else { Import-209Config }
    if (-not $ComputerName) {
        $ComputerName = @(Invoke-Command -ComputerName $config.ComputerName -ScriptBlock {
            Get-ADComputer -Filter "Name -like 'PCLAB*'" | Where-Object { $_.Name -ne $env:COMPUTERNAME } | Select-Object -ExpandProperty Name
        } | Sort-Object)
    }
    foreach ($pc in $ComputerName) {
        $rpc = Test-TcpPort $pc 135
        $winrm = Test-TcpPort $pc 5985
        $smb = Test-TcpPort $pc 445
        $canRun = $false
        if ($winrm) { try { $canRun = [bool](Invoke-Command -ComputerName $pc -ScriptBlock { $true } -ErrorAction Stop) } catch { $canRun = $false } }
        [pscustomobject]@{ PC = $pc; Rpc135 = $rpc; WinRM5985 = $winrm; Smb445 = $smb; CanRun = $canRun; Verdict = Get-AccessVerdict -Rpc $rpc -WinRM $winrm -Smb $smb -CanRun $canRun }
    }
}

Export-ModuleMember -Function Import-209Config, Get-CanvasRoster, Get-LabAccounts, Join-Students, New-StatusReport, Show-LabStatus,
    Test-LabPcAccess, Get-AccessVerdict, New-StartingPassword, Get-PeriodGroup, New-AccountPlan, Format-Slips, Sync-LabAccounts,
    Select-Students, New-ResetPlan, Reset-LabPasswords, New-UsernamePlan, Update-LabUsernames, Read-Slips, Merge-Slips, Export-SlipsPdf, Get-PeriodNumber
