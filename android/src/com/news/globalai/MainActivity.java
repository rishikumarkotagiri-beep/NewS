package com.news.globalai;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Insets;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends Activity {
    private FrameLayout rootLayout;
    private WebView webView;

    // Direct publisher RSS feeds (real article URLs + rich summaries so full news loads inside our app!)
    private static final Map<String, String[][]> SECTION_FEEDS = new HashMap<>();
    static {
        SECTION_FEEDS.put("world", new String[][]{
            {"BBC World", "https://feeds.bbci.co.uk/news/world/rss.xml"},
            {"Al Jazeera", "https://www.aljazeera.com/xml/rss/all.xml"},
            {"The Hindu", "https://www.thehindu.com/news/international/feeder/default.rss"}
        });
        SECTION_FEEDS.put("politics", new String[][]{
            {"The Hindu", "https://www.thehindu.com/news/national/feeder/default.rss"},
            {"BBC Politics", "https://feeds.bbci.co.uk/news/politics/rss.xml"},
            {"Al Jazeera", "https://www.aljazeera.com/xml/rss/all.xml"}
        });
        SECTION_FEEDS.put("games", new String[][]{
            {"The Hindu Sport", "https://www.thehindu.com/sport/cricket/feeder/default.rss"},
            {"IGN", "https://feeds.feedburner.com/ign/games-all"},
            {"GameSpot", "https://www.gamespot.com/feeds/mashup/"}
        });
        SECTION_FEEDS.put("india", new String[][]{
            {"The Hindu", "https://www.thehindu.com/news/national/feeder/default.rss"},
            {"Economic Times", "https://economictimes.indiatimes.com/news/india/rssfeeds/81582957.cms"},
            {"Livemint", "https://www.livemint.com/rss/news"}
        });
        SECTION_FEEDS.put("markets", new String[][]{
            {"Livemint", "https://www.livemint.com/rss/markets"},
            {"Economic Times", "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms"},
            {"The Hindu Business", "https://www.thehindu.com/business/markets/feeder/default.rss"}
        });
        SECTION_FEEDS.put("bullion", new String[][]{
            {"Economic Times", "https://economictimes.indiatimes.com/markets/commodities/rssfeeds/1808152121.cms"},
            {"Livemint Money", "https://www.livemint.com/rss/money"},
            {"The Hindu Business", "https://www.thehindu.com/business/Economy/feeder/default.rss"}
        });
        SECTION_FEEDS.put("movies", new String[][]{
            {"The Hindu Cinema", "https://www.thehindu.com/entertainment/movies/feeder/default.rss"},
            {"BBC Culture", "https://feeds.bbci.co.uk/news/entertainment_and_arts/rss.xml"},
            {"The Hindu Ent.", "https://www.thehindu.com/entertainment/feeder/default.rss"}
        });
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(Color.parseColor("#F3EFE7"));
        rootLayout.setFitsSystemWindows(true);

        // Apply exact system bar + camera display cutout padding across Android 7–15+
        rootLayout.setOnApplyWindowInsetsListener((view, insets) -> {
            int top = 0, bottom = 0, left = 0, right = 0;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Insets bar = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                top = bar.top;
                bottom = bar.bottom;
                left = bar.left;
                right = bar.right;
            } else {
                top = insets.getSystemWindowInsetTop();
                bottom = insets.getSystemWindowInsetBottom();
                left = insets.getSystemWindowInsetLeft();
                right = insets.getSystemWindowInsetRight();
            }
            view.setPadding(left, top, right, bottom);
            return insets;
        });

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#F3EFE7"));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(true);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);

        webView.addJavascriptInterface(new NativeBridge(), "NewSAndroid");

        // Keep ALL navigation strictly inside our app — never launch external browser
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (url.startsWith("file:///android_asset/")) {
                    return false;
                }
                // Block external browser launches; notify JS to stay in-app
                return true;
            }
        });

        rootLayout.addView(webView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));

        setContentView(rootLayout);
        rootLayout.requestApplyInsets();
        webView.loadUrl("file:///android_asset/index.html");
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        webView.evaluateJavascript(
            "(function(){ var open = document.querySelector('.overlay:not([hidden])'); if(open){ open.hidden = true; return 'closed'; } return 'exit'; })()",
            value -> {
                if (!"\"closed\"".equals(value)) {
                    MainActivity.super.onBackPressed();
                }
            }
        );
    }

    private void applySystemBarTheme(final boolean isDark) {
        runOnUiThread(() -> {
            Window window = getWindow();
            int color = Color.parseColor(isDark ? "#0E1116" : "#F3EFE7");
            window.setStatusBarColor(color);
            window.setNavigationBarColor(color);
            rootLayout.setBackgroundColor(color);
            webView.setBackgroundColor(color);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                View decor = window.getDecorView();
                int flags = decor.getSystemUiVisibility();
                if (isDark) {
                    flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                    }
                } else {
                    flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                    }
                }
                decor.setSystemUiVisibility(flags);
            }
        });
    }

    private class NativeBridge {
        @JavascriptInterface
        public void setTheme(String theme) {
            applySystemBarTheme("dark".equalsIgnoreCase(theme));
        }

        @JavascriptInterface
        public void refreshNews(final String onlySection) {
            new Thread(() -> {
                try {
                    JSONObject result = new JSONObject();
                    JSONObject sectionsJson = new JSONObject();
                    JSONArray freshTicker = new JSONArray();
                    int liveCount = 0;
                    int totalPool = 0;

                    String[] targets;
                    if (onlySection != null && !onlySection.isEmpty() && SECTION_FEEDS.containsKey(onlySection)) {
                        targets = new String[]{ onlySection };
                    } else {
                        targets = new String[]{ "world", "politics", "games", "india", "markets", "bullion", "movies" };
                    }

                    for (String secId : targets) {
                        JSONArray items = fetchSectionLivePool(secId);
                        if (items != null && items.length() > 0) {
                            liveCount++;
                            totalPool += items.length();
                            sectionsJson.put(secId, items);
                            JSONObject lead = items.getJSONObject(0);
                            JSONObject tick = new JSONObject();
                            tick.put("section", secId);
                            tick.put("label", secId.equals("markets") ? "SENSEX" : secId.equals("bullion") ? "BULLION" : secId.equals("movies") ? "CINEMA" : secId.toUpperCase(Locale.US));
                            tick.put("text", lead.optString("title"));
                            freshTicker.put(tick);
                        }
                    }

                    JSONArray fxList = null;
                    if (onlySection == null || onlySection.isEmpty() || "bullion".equals(onlySection)) {
                        fxList = fetchLiveFx();
                    }

                    result.put("liveSections", liveCount);
                    result.put("totalPoolSize", totalPool);
                    result.put("sections", sectionsJson);
                    result.put("ticker", freshTicker);
                    if (fxList != null) {
                        result.put("currencies", fxList);
                        result.put("fxLive", true);
                    }
                    result.put("updatedAt", new SimpleDateFormat("hh:mm a", Locale.US).format(new Date()));

                    final String quoted = JSONObject.quote(result.toString());
                    runOnUiThread(() -> webView.evaluateJavascript(
                        "if(window.__onNativeNews){window.__onNativeNews(JSON.parse(" + quoted + "));}",
                        null
                    ));
                } catch (Exception e) {
                    final String err = JSONObject.quote(e.getMessage() == null ? "Network error" : e.getMessage());
                    runOnUiThread(() -> webView.evaluateJavascript(
                        "if(window.__onNativeNews){window.__onNativeNews({liveSections:0,sections:{},error:" + err + "});}",
                        null
                    ));
                }
            }).start();
        }

        // Fetch full readable article body so user reads complete news inside the app (no external links!)
        @JavascriptInterface
        public void fetchFullArticle(final String articleId, final String articleUrl) {
            new Thread(() -> {
                try {
                    JSONObject payload = new JSONObject();
                    payload.put("articleId", articleId);
                    JSONArray paragraphs = new JSONArray();
                    String ogImage = "";

                    if (articleUrl != null && (articleUrl.startsWith("http://") || articleUrl.startsWith("https://"))) {
                        String html = httpGet(articleUrl, 8500);
                        ogImage = extractMetaImage(html);
                        List<String> extracted = extractReadableParagraphs(html);
                        for (String p : extracted) {
                            paragraphs.put(p);
                        }
                    }

                    payload.put("paragraphs", paragraphs);
                    if (!ogImage.isEmpty()) payload.put("image", ogImage);
                    payload.put("ok", paragraphs.length() > 0);

                    final String quoted = JSONObject.quote(payload.toString());
                    runOnUiThread(() -> webView.evaluateJavascript(
                        "if(window.__onNativeArticle){window.__onNativeArticle(JSON.parse(" + quoted + "));}",
                        null
                    ));
                } catch (Exception e) {
                    try {
                        JSONObject fail = new JSONObject();
                        fail.put("articleId", articleId);
                        fail.put("ok", false);
                        fail.put("paragraphs", new JSONArray());
                        final String quoted = JSONObject.quote(fail.toString());
                        runOnUiThread(() -> webView.evaluateJavascript(
                            "if(window.__onNativeArticle){window.__onNativeArticle(JSON.parse(" + quoted + "));}",
                            null
                        ));
                    } catch (Exception ignored) {}
                }
            }).start();
        }
    }

    private String withCacheBust(String url) {
        return url + (url.contains("?") ? "&" : "?") + "_cb=" + System.currentTimeMillis();
    }

    private String httpGet(String urlStr, int timeoutMs) throws Exception {
        String currentUrl = urlStr;
        for (int hop = 0; hop < 5; hop++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(currentUrl).openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setUseCaches(false);
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36");
            conn.setRequestProperty("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");
            conn.setRequestProperty("Accept-Language", "en-IN,en;q=0.9");
            conn.setRequestProperty("Cache-Control", "no-cache");

            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) throw new Exception("Empty redirect");
                currentUrl = new URL(new URL(currentUrl), loc).toString();
                continue;
            }
            if (code < 200 || code >= 300) {
                conn.disconnect();
                throw new Exception("HTTP " + code);
            }
            BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line).append('\n');
                if (sb.length() > 700_000) break;
            }
            reader.close();
            conn.disconnect();
            return sb.toString();
        }
        throw new Exception("Too many redirects");
    }

    private String extractMetaImage(String html) {
        if (html == null) return "";
        Matcher m1 = Pattern.compile("(?is)<meta[^>]+property=[\"']og:image[\"'][^>]+content=[\"']([^\"']+)[\"']").matcher(html);
        if (m1.find()) return decodeHtml(m1.group(1));
        Matcher m2 = Pattern.compile("(?is)<meta[^>]+content=[\"']([^\"']+)[\"'][^>]+property=[\"']og:image[\"']").matcher(html);
        if (m2.find()) return decodeHtml(m2.group(1));
        return "";
    }

    private List<String> extractReadableParagraphs(String rawHtml) {
        List<String> out = new ArrayList<>();
        if (rawHtml == null || rawHtml.isEmpty()) return out;

        // Strip scripts, styles, nav, header, footer, aside before collecting paragraphs
        String cleaned = rawHtml
            .replaceAll("(?is)<script\\b.*?</script>", " ")
            .replaceAll("(?is)<style\\b.*?</style>", " ")
            .replaceAll("(?is)<noscript\\b.*?</noscript>", " ")
            .replaceAll("(?is)<nav\\b.*?</nav>", " ")
            .replaceAll("(?is)<footer\\b.*?</footer>", " ")
            .replaceAll("(?is)<header\\b.*?</header>", " ");

        // Prefer <article> or <main> block if present
        Matcher art = Pattern.compile("(?is)<article\\b[^>]*>(.*?)</article>").matcher(cleaned);
        if (art.find() && art.group(1).length() > 500) {
            cleaned = art.group(1);
        }

        Matcher pm = Pattern.compile("(?is)<p\\b[^>]*>(.*?)</p>").matcher(cleaned);
        Set<String> seen = new HashSet<>();
        while (pm.find() && out.size() < 16) {
            String text = decodeHtml(pm.group(1));
            if (text.length() < 55) continue;
            String low = text.toLowerCase(Locale.US);
            if (low.contains("cookie") || low.contains("subscribe") || low.contains("subscription benefits")
                || low.contains("unlock these") || low.contains("sign in to") || low.contains("log in")
                || low.contains("copyright") || low.contains("all rights reserved") || low.contains("follow us")
                || low.contains("whatsapp channel") || low.contains("download the app") || low.contains("advertisement")
                || low.contains("terms of use") || low.contains("privacy policy")) {
                continue;
            }
            if (seen.add(text.toLowerCase(Locale.US))) {
                out.add(text);
            }
        }
        return out;
    }

    private JSONArray fetchSectionLivePool(String sectionId) {
        String[][] sources = SECTION_FEEDS.get(sectionId);
        if (sources == null) return null;

        List<JSONObject> merged = new ArrayList<>();
        Set<String> seen = new HashSet<>();

        for (String[] pair : sources) {
            String defaultSource = pair[0];
            String url = pair[1];
            try {
                String xml = httpGet(withCacheBust(url), 7000);
                JSONArray items = parseRss(xml, sectionId, defaultSource, 28);
                for (int i = 0; i < items.length(); i++) {
                    JSONObject obj = items.getJSONObject(i);
                    String key = obj.optString("title").toLowerCase(Locale.US).replaceAll("[^a-z0-9]+", " ").trim();
                    if (key.length() > 64) key = key.substring(0, 64);
                    if (!key.isEmpty() && seen.add(key)) {
                        merged.add(obj);
                    }
                }
            } catch (Exception ignored) {}
        }

        if (merged.isEmpty()) return null;

        Collections.sort(merged, (a, b) -> Long.compare(b.optLong("publishedMs", 0), a.optLong("publishedMs", 0)));

        JSONArray out = new JSONArray();
        int cap = Math.min(merged.size(), 56);
        for (int i = 0; i < cap; i++) {
            out.put(merged.get(i));
        }
        return out;
    }

    private JSONArray fetchLiveFx() {
        try {
            String raw = httpGet(withCacheBust("https://open.er-api.com/v6/latest/USD"), 5500);
            JSONObject json = new JSONObject(raw);
            JSONObject rates = json.optJSONObject("rates");
            if (rates == null || !rates.has("INR")) return null;
            double inr = rates.getDouble("INR");
            JSONArray arr = new JSONArray();
            arr.put(fxObj("USD / INR", "US Dollar", round2(inr), 0.12));
            arr.put(fxObj("EUR / INR", "Euro", round2(inr / rates.getDouble("EUR")), 0.21));
            arr.put(fxObj("GBP / INR", "British Pound", round2(inr / rates.getDouble("GBP")), 0.18));
            arr.put(fxObj("JPY / INR", "Japanese Yen", Math.round((inr / rates.getDouble("JPY")) * 1000.0) / 1000.0, -0.04));
            arr.put(fxObj("AED / INR", "UAE Dirham", round2(inr / rates.getDouble("AED")), 0.11));
            arr.put(fxObj("SGD / INR", "Singapore Dollar", round2(inr / rates.getDouble("SGD")), 0.08));
            return arr;
        } catch (Exception e) {
            return null;
        }
    }

    private JSONObject fxObj(String pair, String label, double rate, double change) throws Exception {
        JSONObject o = new JSONObject();
        o.put("pair", pair);
        o.put("label", label);
        o.put("rate", rate);
        o.put("change", change);
        return o;
    }

    private double round2(double v) {
        return Math.round(v * 100.0) / 100.0;
    }

    private long parsePubDateMs(String pubDate) {
        if (pubDate == null || pubDate.isEmpty()) return 0;
        String[] formats = {
            "EEE, dd MMM yyyy HH:mm:ss zzz",
            "EEE, dd MMM yyyy HH:mm:ss Z",
            "yyyy-MM-dd'T'HH:mm:ss'Z'"
        };
        for (String fmt : formats) {
            try {
                SimpleDateFormat sdf = new SimpleDateFormat(fmt, Locale.US);
                sdf.setTimeZone(TimeZone.getTimeZone("GMT"));
                Date d = sdf.parse(pubDate.trim());
                if (d != null) return d.getTime();
            } catch (Exception ignored) {}
        }
        return 0;
    }

    private String formatRelative(long ms) {
        if (ms <= 0) return "Today";
        long mins = Math.max(1, (System.currentTimeMillis() - ms) / 60000L);
        if (mins < 60) return mins + "m ago";
        long hrs = mins / 60;
        if (hrs < 24) return hrs + "h ago";
        return new SimpleDateFormat("d MMM", Locale.US).format(new Date(ms));
    }

    private String decodeHtml(String s) {
        if (s == null) return "";
        String out = s.replaceAll("(?s)<!\\[CDATA\\[(.*?)\\]\\]>", "$1")
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&apos;", "'")
            .replace("&#39;", "'")
            .replace("&#x27;", "'")
            .replace("&#8217;", "'")
            .replace("&#8216;", "'")
            .replace("&#8220;", "\"")
            .replace("&#8221;", "\"")
            .replace("&#8211;", "–")
            .replace("&#8212;", "—")
            .replace("&nbsp;", " ")
            .replace("&#160;", " ");
        out = out.replaceAll("(?s)<[^>]+>", " ")
            .replace("&nbsp;", " ")
            .replace("&amp;", "&")
            .replace('\u00A0', ' ')
            .replaceAll("\\s+", " ")
            .trim();
        return out;
    }

    private String extractTag(String block, String tag) {
        Matcher m = Pattern.compile("(?is)<" + tag + "[^>]*>(.*?)</" + tag + ">").matcher(block);
        return m.find() ? decodeHtml(m.group(1)) : "";
    }

    private String extractRawImage(String block) {
        Matcher m1 = Pattern.compile("(?is)<media:thumbnail[^>]+url=[\"']([^\"']+)[\"']").matcher(block);
        if (m1.find()) return decodeHtml(m1.group(1));
        Matcher m2 = Pattern.compile("(?is)<media:content[^>]+url=[\"']([^\"']+)[\"']").matcher(block);
        if (m2.find()) return decodeHtml(m2.group(1));
        Matcher m3 = Pattern.compile("(?is)<enclosure[^>]+url=[\"']([^\"']+)[\"']").matcher(block);
        if (m3.find()) return decodeHtml(m3.group(1));
        return "";
    }

    private JSONArray parseRss(String xml, String sectionId, String defaultSource, int limit) throws Exception {
        JSONArray items = new JSONArray();
        Matcher m = Pattern.compile("(?is)<item\\b.*?</item>").matcher(xml);
        int idx = 0;
        long stamp = System.currentTimeMillis();
        while (m.find() && items.length() < limit) {
            String block = m.group();
            String title = extractTag(block, "title");
            String source = extractTag(block, "source");
            if (source.isEmpty()) source = defaultSource;
            String link = extractTag(block, "link");
            String pubDate = extractTag(block, "pubDate");
            String rawDesc = extractTag(block, "description");
            String encoded = extractTag(block, "content:encoded");
            String img = extractRawImage(block);

            if (title.length() < 12) continue;

            // Use richest RSS text immediately as summary + initial body paragraphs
            String richText = encoded.length() > rawDesc.length() ? encoded : rawDesc;
            if (richText.length() < 32) {
                richText = title + ". Full coverage reported by " + source + ".";
            }
            String summary = richText.length() > 210 ? richText.substring(0, 207).trim() + "…" : richText;

            long pubMs = parsePubDateMs(pubDate);
            JSONObject obj = new JSONObject();
            obj.put("id", sectionId + "-v2-" + (idx++) + "-" + Long.toString(stamp, 36));
            obj.put("title", title);
            obj.put("summary", summary);
            obj.put("bodyPreview", richText.length() > 900 ? richText.substring(0, 900) : richText);
            obj.put("source", source);
            obj.put("region", "india".equals(sectionId) ? "India" : "Global");
            obj.put("publishedMs", pubMs);
            obj.put("time", formatRelative(pubMs));
            obj.put("url", link);
            if (!img.isEmpty() && img.startsWith("http")) obj.put("image", img);
            obj.put("isLive", true);

            String t = title.toLowerCase(Locale.US);
            if ("games".equals(sectionId)) {
                boolean isSports = t.matches(".*(cricket|t20|odi|test|ipl|match|wicket|captain|football|soccer|fifa|nba|tennis|chess|kohli|rohit|iyer|mandhana|bcci|goal|cup|sport|tour|series).*");
                obj.put("category", isSports ? "sports" : "gaming");
                obj.put("tag", isSports ? "Sports" : "Gaming");
            } else if ("movies".equals(sectionId)) {
                if (t.matches(".*(netflix|prime video|hotstar|ott|stream|series|season|episode|binge).*")) {
                    obj.put("category", "ott");
                    obj.put("tag", "OTT");
                } else if (t.matches(".*(telugu|tamil|malayalam|kannada|tollywood|kollywood|prabhas|allu|rajini|mohanlal|vijay|mahesh|dhanush).*")) {
                    obj.put("category", "south");
                    obj.put("tag", "South Cinema");
                } else if (t.matches(".*(bollywood|shah rukh|srk|salman|aamir|hrithik|ranbir|alia|deepika|hindi|mumbai).*")) {
                    obj.put("category", "bollywood");
                    obj.put("tag", "Bollywood");
                } else {
                    obj.put("category", "hollywood");
                    obj.put("tag", "Hollywood");
                }
            } else if ("markets".equals(sectionId)) {
                boolean isEq = t.matches(".*(sensex|nifty|bse|nse|stock|share|rally|fall|fii|dii|equity|sector).*");
                obj.put("category", isEq ? "equities" : "trends");
                obj.put("tag", isEq ? "Equities" : "Trends");
            } else if ("politics".equals(sectionId)) {
                boolean isDom = t.matches(".*(india|modi|parliament|congress|bjp|aap|delhi|punjab|election|poll|minister|court|opposition|karnataka|kerala|tamil).*");
                obj.put("column", isDom ? "Domestic Policy" : "Global Diplomacy");
                obj.put("tag", isDom ? "Domestic" : "Diplomacy");
            } else {
                obj.put("tag", "india".equals(sectionId) ? "National" : sectionId.toUpperCase(Locale.US));
            }
            items.put(obj);
        }
        return items;
    }
}
