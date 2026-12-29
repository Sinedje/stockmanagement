$htmlUrl = 'http://localhost:5173/cahier-tests.html'
$tempPdf = 'C:\Users\BSE\Cahier_de_Tests_Stock_Expert.pdf'
$finalPdf = (Get-Item ".").FullName + "\Cahier_de_Tests_Stock_Expert.pdf"

if (Test-Path $tempPdf) { Remove-Item $tempPdf -Force }

$chrome = "C:\Program Files\Google\Chrome\Application\chrome.exe"
$args = @(
    "--headless=new",
    "--disable-gpu",
    "--no-pdf-header-footer",
    "--print-to-pdf=$tempPdf",
    $htmlUrl
)

Write-Output "Generating PDF from $htmlUrl to $tempPdf..."
Start-Process -FilePath $chrome -ArgumentList $args -Wait

if (Test-Path $tempPdf) {
    Copy-Item $tempPdf $finalPdf -Force
    $item = Get-Item $finalPdf
    Write-Output "SUCCESS!"
    Write-Output "File: $($item.FullName)"
    Write-Output "Size: $($item.Length) bytes"
} else {
    Write-Error "Failed to generate PDF at $tempPdf"
}
