@{
    RootModule        = 'Room209.psm1'
    ModuleVersion     = '0.1.0'
    GUID              = 'b1f0f3a4-6a52-4f0e-9a43-5c0d7e1b2209'
    Author            = 'Mr. Levine'
    Description       = 'Lab logins driven by Canvas rosters.'
    PowerShellVersion = '5.1'
    FunctionsToExport = @('Import-209Config', 'Get-CanvasRoster', 'Get-LabAccounts', 'Join-Students', 'New-StatusReport', 'Show-LabStatus', 'Test-LabPcAccess', 'Get-AccessVerdict',
                          'New-StartingPassword', 'Get-PeriodGroup', 'New-AccountPlan', 'Format-Slips', 'Sync-LabAccounts',
                          'Select-Students', 'New-ResetPlan', 'Reset-LabPasswords',
                          'New-UsernamePlan', 'Update-LabUsernames',
                          'Read-Slips', 'Merge-Slips', 'Export-SlipsPdf', 'Get-PeriodNumber')
    CmdletsToExport   = @()
    VariablesToExport = @()
    AliasesToExport   = @()
}
