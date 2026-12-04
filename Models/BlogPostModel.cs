using GTX.Helpers;
using Services;
using System;
using System.ComponentModel.DataAnnotations;
using System.Text.RegularExpressions;
using System.Web.Mvc;

namespace GTX.Models
{
    public class BlogPostModel
    {
        private static readonly Regex InstagramReelPath = new Regex(@"\A/reel/([A-Za-z0-9_-]+)/?\z");
        private static readonly Regex YouTubeShortPath = new Regex(@"\A/shorts/([A-Za-z0-9_-]{11})/?\z");

        public int Id { get; set; }

        [Required, StringLength(200)]
        public string Title { get; set; } = "";

        public string ArticleURL { get; set; }

        public string MediaURL { get; set; }

        public string SafeMediaUrl
        {
            get
            {
                var value = MediaURL?.Trim();
                var safeValue = SecuritySanitizer.SanitizeHttpOrRelativeUrl(value);
                if (safeValue == null) return null;
                // Keep escaped query values intact for signed media links.
                return value.StartsWith("~/", StringComparison.Ordinal) ? safeValue : value;
            }
        }

        public string VideoContentType
        {
            get
            {
                var safeUrl = SafeMediaUrl;
                if (string.IsNullOrWhiteSpace(safeUrl)) return null;

                var path = safeUrl.StartsWith("/", StringComparison.Ordinal)
                    ? safeUrl.Split(new[] { '?', '#' }, 2)[0]
                    : new Uri(safeUrl, UriKind.Absolute).AbsolutePath;

                if (path.EndsWith(".mp4", StringComparison.OrdinalIgnoreCase)
                    || path.EndsWith(".m4v", StringComparison.OrdinalIgnoreCase)) return "video/mp4";
                if (path.EndsWith(".webm", StringComparison.OrdinalIgnoreCase)) return "video/webm";
                if (path.EndsWith(".ogv", StringComparison.OrdinalIgnoreCase)) return "video/ogg";
                return null;
            }
        }

        public BlogVideoEmbed VideoEmbed
        {
            get
            {
                if (!Uri.TryCreate(SafeMediaUrl, UriKind.Absolute, out var url)
                    || (url.Scheme != Uri.UriSchemeHttp && url.Scheme != Uri.UriSchemeHttps)
                    || !url.IsDefaultPort || url.UserInfo.Length != 0)
                    return null;

                switch (url.Host)
                {
                    case "instagram.com":
                    case "www.instagram.com":
                        var reel = InstagramReelPath.Match(url.AbsolutePath);
                        if (!reel.Success) return null;
                        var shortcode = reel.Groups[1].Value;
                        var reelUrl = "https://www.instagram.com/reel/" + shortcode + "/";
                        return new BlogVideoEmbed(reelUrl, reelUrl + "embed/",
                            "https://www.instagram.com/p/" + shortcode + "/media/?size=m", isYouTube: false);

                    case "youtube.com":
                    case "www.youtube.com":
                    case "m.youtube.com":
                        var shortVideo = YouTubeShortPath.Match(url.AbsolutePath);
                        if (!shortVideo.Success) return null;
                        var id = shortVideo.Groups[1].Value;
                        return new BlogVideoEmbed("https://www.youtube.com/shorts/" + id,
                            "https://www.youtube-nocookie.com/embed/" + id + "?playsinline=1",
                            "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg", isYouTube: true);

                    default:
                        return null;
                }
            }
        }

        [Required]
        [AllowHtml]
        public string Content { get; set; } = "";

        public string Author { get; set; }

        public bool IsPublished { get; set; }

        public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

        public static BlogPost ToEntity(BlogPostModel m)
        {
            if (m == null) return null;

            return new BlogPost
            {
                Id = m.Id,
                Title = m.Title?.Trim(),
                ArticleURL = SecuritySanitizer.SanitizeHttpOrRelativeUrl(m.ArticleURL),
                MediaURL = m.SafeMediaUrl,
                Content = SecuritySanitizer.SanitizeRichHtml(m.Content),
                Author = string.IsNullOrWhiteSpace(m.Author) ? null : m.Author.Trim(),
                IsPublished = m.IsPublished,
                CreatedAt = m.CreatedAt
            };
        }

        public static BlogPostModel FromEntity(BlogPost e)
        {
            if (e == null) return null;

            return new BlogPostModel
            {
                Id = e.Id,
                Title = e.Title,
                ArticleURL = e.ArticleURL,
                MediaURL = e.MediaURL,
                Content = e.Content,
                Author = e.Author,
                IsPublished = e.IsPublished,
                CreatedAt = e.CreatedAt
            };
        }
    }

    public sealed class BlogVideoEmbed
    {
        internal BlogVideoEmbed(string url, string embedUrl, string thumbnailUrl, bool isYouTube)
        {
            Url = url;
            EmbedUrl = embedUrl;
            ThumbnailUrl = thumbnailUrl;
            IsYouTube = isYouTube;
        }

        public string Url { get; }
        public string EmbedUrl { get; }
        public string ThumbnailUrl { get; }
        public bool IsYouTube { get; }
        public string Title => IsYouTube ? "YouTube Short" : "Instagram Reel";
        public string LinkText => IsYouTube ? "Open on YouTube" : "Open on Instagram";
    }
}
