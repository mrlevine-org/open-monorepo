# Copy to C:\Users\<you>\Secrets\209.config.psd1 and fill in. The real file never goes in the repo.
@{
    CanvasEnvFile = 'C:\Users\<you>\Secrets\canvas-teacher.env'   # holds CANVAS_BASE_URL and CANVAS_TOKEN
    ComputerName  = '<lab server name>'
    StudentsOU    = 'OU=Students,DC=<domain>,DC=local'
    ReportFolder  = 'C:\Users\<you>\Documents\209-reports'        # outside the repo: reports name students
}
