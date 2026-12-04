# Run after a Debug build with Windows PowerShell. No network or database calls.
$ErrorActionPreference = 'Stop'
$repoPath = Split-Path $PSScriptRoot -Parent
Add-Type -AssemblyName System.Web
Add-Type -Path (Join-Path $repoPath 'bin/Common.dll')
Add-Type -Path (Join-Path $repoPath 'bin/Services.dll')
[void][Reflection.Assembly]::LoadFrom((Join-Path $repoPath 'bin/System.Web.Mvc.dll'))
[void][Reflection.Assembly]::LoadFrom((Join-Path $repoPath 'bin/GTX.dll'))

$reelUrl = 'https://www.instagram.com/reel/DgLSZ26hmKF/'
$reelShareUrl = $reelUrl + '?utm_source=ig_web_copy_link&jplx=MzRlODBiNWFlZA==&avpt=MzRlODBiNWFlZA=='
$shortId = 'SP6Jyl0sI8Y'
$shortUrl = 'https://www.youtube.com/shorts/' + $shortId
$shortShareUrl = 'https://youtube.com/shorts/' + $shortId + '?si=n7rG4Xh8GY-5VoUf'
$shortEmbedUrl = 'https://www.youtube-nocookie.com/embed/' + $shortId + '?playsinline=1'
$cases = @(
    @{ Url = 'https://cdn.example.com/car.mp4'; Type = 'video/mp4' },
    @{ Url = ' https://cdn.example.com/car.MP4?token=A%2BB#preview '; Type = 'video/mp4' },
    @{ Url = 'http://cdn.example.com/car.m4v'; Type = 'video/mp4' },
    @{ Url = 'https://cdn.example.com/car.webm?download=1'; Type = 'video/webm' },
    @{ Url = 'https://cdn.example.com/car.OGV#preview'; Type = 'video/ogg' },
    @{ Url = '/uploads/car.mp4?token=unchanged'; Type = 'video/mp4' },
    @{ Url = '/uploads/car.WEBM#preview'; Type = 'video/webm' },
    @{ Url = 'https://cdn.example.com/car.jpg'; Type = $null },
    @{ Url = 'https://cdn.example.com/car.webp?name=car.mp4'; Type = $null },
    @{ Url = 'https://cdn.example.com/photo.png#car.mp4'; Type = $null },
    @{ Url = 'https://car.mp4'; Type = $null },
    @{ Url = 'https://cdn.example.com/car.mp4/image.jpg'; Type = $null },
    @{ Url = 'https://www.youtube.com/watch?v=example'; Type = $null },
    @{ Url = $reelShareUrl; ViewUrl = $reelUrl; EmbedUrl = $reelUrl + 'embed/'; ThumbnailUrl = 'https://www.instagram.com/p/DgLSZ26hmKF/media/?size=m' },
    @{ Url = ' http://Instagram.com:80/reel/AbC_12-xy#preview '; ViewUrl = 'https://www.instagram.com/reel/AbC_12-xy/'; EmbedUrl = 'https://www.instagram.com/reel/AbC_12-xy/embed/'; ThumbnailUrl = 'https://www.instagram.com/p/AbC_12-xy/media/?size=m' },
    @{ Url = 'https://instagram.com.example.com/reel/DgLSZ26hmKF/' },
    @{ Url = 'https://malicious.instagram.com/reel/DgLSZ26hmKF/' },
    @{ Url = 'https://user@www.instagram.com/reel/DgLSZ26hmKF/' },
    @{ Url = 'https://www.instagram.com:444/reel/DgLSZ26hmKF/' },
    @{ Url = 'https://www.instagram.com/Reel/DgLSZ26hmKF/' },
    @{ Url = 'https://www.instagram.com/reel/DgLSZ26hmKF/embed/' },
    @{ Url = 'https://www.instagram.com/reel/DgLSZ26hmKF%2Fextra/' },
    @{ Url = '/reel/DgLSZ26hmKF/' },
    @{ Url = '//www.instagram.com/reel/DgLSZ26hmKF/' },
    @{ Url = 'ftp://www.instagram.com/reel/DgLSZ26hmKF/' },
    @{ Url = $shortUrl; ViewUrl = $shortUrl; EmbedUrl = $shortEmbedUrl; ThumbnailUrl = "https://i.ytimg.com/vi/$shortId/hqdefault.jpg"; IsYouTube = $true },
    @{ Url = $shortShareUrl; ViewUrl = $shortUrl; EmbedUrl = $shortEmbedUrl; ThumbnailUrl = "https://i.ytimg.com/vi/$shortId/hqdefault.jpg"; IsYouTube = $true },
    @{ Url = " http://m.YouTube.com:80/shorts/$shortId/?si=tracking "; ViewUrl = $shortUrl; EmbedUrl = $shortEmbedUrl; ThumbnailUrl = "https://i.ytimg.com/vi/$shortId/hqdefault.jpg"; IsYouTube = $true },
    @{ Url = 'https://youtube.com/shorts/AbC123_-xYz'; ViewUrl = 'https://www.youtube.com/shorts/AbC123_-xYz'; EmbedUrl = 'https://www.youtube-nocookie.com/embed/AbC123_-xYz?playsinline=1'; ThumbnailUrl = 'https://i.ytimg.com/vi/AbC123_-xYz/hqdefault.jpg'; IsYouTube = $true },
    @{ Url = "https://www.youtube.com.example.com/shorts/$shortId" },
    @{ Url = "https://unknown.youtube.com/shorts/$shortId" },
    @{ Url = "https://youtu.be/shorts/$shortId" },
    @{ Url = "https://www.youtube.com:444/shorts/$shortId" },
    @{ Url = "https://user@www.youtube.com/shorts/$shortId" },
    @{ Url = "ftp://www.youtube.com/shorts/$shortId" },
    @{ Url = "//www.youtube.com/shorts/$shortId" },
    @{ Url = "/shorts/$shortId" },
    @{ Url = "https://www.youtube.com/Shorts/$shortId" },
    @{ Url = "$shortUrl/extra" },
    @{ Url = "https://www.youtube.com/shorts/AbC123_-xY" },
    @{ Url = "https://www.youtube.com/shorts/AbC123_-xYzz" },
    @{ Url = "https://www.youtube.com/shorts/AbC123!_xYz" },
    @{ Url = '//cdn.example.com/car.mp4'; Type = $null },
    @{ Url = 'javascript:alert(1).mp4'; Type = $null },
    @{ Url = 'data:video/mp4;base64,AAAA'; Type = $null },
    @{ Url = 'file:///C:/car.mp4'; Type = $null },
    @{ Url = 'ftp://cdn.example.com/car.mp4'; Type = $null },
    @{ Url = ''; Type = $null },
    @{ Url = $null; Type = $null }
)
foreach ($case in $cases) {
    $model = New-Object GTX.Models.BlogPostModel
    $model.MediaURL = $case.Url
    if ($model.VideoContentType -cne $case.Type) {
        throw ('Incorrect video classification for: ' + $case.Url)
    }
    $embed = $model.VideoEmbed
    if ($embed.Url -cne $case.ViewUrl -or $embed.EmbedUrl -cne $case.EmbedUrl -or $embed.ThumbnailUrl -cne $case.ThumbnailUrl) {
        throw ('Incorrect video embed or thumbnail for: ' + $case.Url)
    }
    if ($embed) {
        $expectedTitle = if ($case.IsYouTube) { 'YouTube Short' } else { 'Instagram Reel' }
        $expectedLinkText = if ($case.IsYouTube) { 'Open on YouTube' } else { 'Open on Instagram' }
        if ($embed.Title -cne $expectedTitle -or $embed.LinkText -cne $expectedLinkText -or $embed.IsYouTube -ne [bool]$case.IsYouTube) {
            throw ('Incorrect video embed provider for: ' + $case.Url)
        }
    }
}

foreach ($url in @('https://cdn.example.com/car.MP4?signature=A%2BB&expires=123#preview', 'https://cdn.example.com/photo.webp?signature=A%2BB', $reelShareUrl, $shortShareUrl)) {
    $model = New-Object GTX.Models.BlogPostModel
    $model.Title = 'Media regression'
    $model.Content = '<p>Vehicle details</p>'
    $model.MediaURL = $url
    $entity = [GTX.Models.BlogPostModel]::ToEntity($model)
    $roundTrip = [GTX.Models.BlogPostModel]::FromEntity($entity)
    if ($entity.MediaURL -cne $url -or $roundTrip.MediaURL -cne $url -or
        $roundTrip.VideoContentType -cne $model.VideoContentType -or
        $roundTrip.VideoEmbed.Url -cne $model.VideoEmbed.Url -or $roundTrip.VideoEmbed.EmbedUrl -cne $model.VideoEmbed.EmbedUrl -or
        $roundTrip.VideoEmbed.ThumbnailUrl -cne $model.VideoEmbed.ThumbnailUrl) {
        throw 'Media URL or classification changed during model/entity round trip.'
    }
}
Write-Output 'PASS: blog images, direct videos, Instagram Reels and YouTube Shorts classify correctly and keep their saved URLs.'
