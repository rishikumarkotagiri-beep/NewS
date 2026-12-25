package com.news.globalai;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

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
    private WebView webView;

    private static final Map<String, String[]> SECTION_FEEDS = new HashMap<>();
    static {
        SECTION_FEEDS.put("world", new String[]{
            "https://news.google.com/rss/headlines/section/topic/WORLD?hl=en-IN&gl=IN&ceid=IN:en",
            "https://feeds.bbci.co.uk/news/world/rss.xml",
            "https://www.thehindu.com/news/international/feeder/default.rss",
            "https://www.aljazeera.com/xml/rss/all.xml"
        });
        SECTION_FEEDS.put("politics", new String[]{
            "https://news.google.com/rss/search?q=global+politics+OR+India+politics&hl=en-IN&gl=IN&ceid=IN:en",
            "https://www.thehindu.com/news/national/feeder/default.rss"
        });
        SECTION_FEEDS.put("games", new String[]{
            "https://news.google.com/rss/search?q=video+games+OR+cricket+news&hl=en-IN&gl=IN&ceid=IN:en",
            "https://news.google.com/rss/search?q=India+cricket+match+OR+IPL+OR+PS5+PC+games&hl=en-IN&gl=IN&ceid=IN:en"
        });
        SECTION_FEEDS.put("india", new String[]{
            "https://news.google.com/rss/headlines/section/topic/NATION?hl=en-IN&gl=IN&ceid=IN:en",
            "https://www.thehindu.com/news/national/feeder/default.rss"
        });
        SECTION_FEEDS.put("markets", new String[]{
            "https://news.google.com/rss/search?q=Sensex+Nifty+stock+market+India&hl=en-IN&gl=IN&ceid=IN:en",
            "https://news.google.com/rss/search?q=NSE+BSE+Indian+economy+business&hl=en-IN&gl=IN&ceid=IN:en"
        });
        SECTION_FEEDS.put("bullion", new String[]{
            "https://news.google.com/rss/search?q=gold+silver+rate+India+USD+INR&hl=en-IN&gl=IN&ceid=IN:en",
            "https://news.google.com/rss/search?q=gold+price+silver+price+rupee+dollar&hl=en-IN&gl=IN&ceid=IN:en"
        });
        SECTION_FEEDS.put("movies", new String[]{
            "https://news.google.com/rss/headlines/section/topic/ENTERTAINMENT?hl=en-IN&gl=IN&ceid=IN:en",
            "https://news.google.com/rss/search?q=Bollywood+Hollywood+South+cinema+OTT+release&hl=en-IN&gl=IN&ceid=IN:en"
        });
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#F3EFE7"));

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);

        webView.addJavascriptInterface(new NativeBridge(), "NewSAndroid");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme();
                if ("http".equals(scheme) || "https".equals(scheme)) {
                    try {
                        Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                        startActivity(intent);
                    } catch (Exception ignored) {}
                    return true;
                }
                return false;
            }
        });

        setContentView(webView);
        webView.loadUrl("file:///android_asset/index.html");
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        webView.evaluateJavascript(
            "(function(){ var open = document.querySelector('.overlay:not([hidden])'); if(open){ open.hidden = true; return 'closed'; } return 'exit'; })()",
            value -> {
                if (!"\"closed\"".equals(value)) {
                    if (webView.canGoBack()) {
                        webView.goBack();
                    } else {
                        MainActivity.super.onBackPressed();
                    }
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
    }

    private String withCacheBust(String url) {
        return url + (url.contains("?") ? "&" : "?") + "_cb=" + System.currentTimeMillis();
    }

    // Explicitly follows HTTP 301/302/303/307/308 redirects (required for Google News topic RSS URLs)
    private String httpGet(String urlStr, int timeoutMs) throws Exception {
        String currentUrl = urlStr;
        for (int hop = 0; hop < 5; hop++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(currentUrl).openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setUseCaches(false);
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) NewS-Global-AI/2.0");
            conn.setRequestProperty("Cache-Control", "no-cache");
            conn.setRequestProperty("Pragma", "no-cache");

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
            }
            reader.close();
            conn.disconnect();
            return sb.toString();
        }
        throw new Exception("Too many redirects");
    }

    // Fetches ALL sources per section, deduplicates, sorts newest-first, returns up to 48 fresh stories
    private JSONArray fetchSectionLivePool(String sectionId) {
        String[] urls = SECTION_FEEDS.get(sectionId);
        if (urls == null) return null;

        List<JSONObject> merged = new ArrayList<>();
        Set<String> seen = new HashSet<>();

        for (String url : urls) {
            try {
                String xml = httpGet(withCacheBust(url), 7000);
                JSONArray items = parseRss(xml, sectionId, 30);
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
        int cap = Math.min(merged.size(), 48);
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
        if (ms <= 0) return "Live";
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

    private JSONArray parseRss(String xml, String sectionId, int limit) throws Exception {
        JSONArray items = new JSONArray();
        Matcher m = Pattern.compile("(?is)<item\\b.*?</item>").matcher(xml);
        int idx = 0;
        long stamp = System.currentTimeMillis();
        while (m.find() && items.length() < limit) {
            String block = m.group();
            String title = extractTag(block, "title");
            String source = extractTag(block, "source");
            String link = extractTag(block, "link");
            String pubDate = extractTag(block, "pubDate");
            String rawDesc = extractTag(block, "description");

            if (title.contains(" - ")) {
                int last = title.lastIndexOf(" - ");
                String suffix = title.substring(last + 3).trim();
                if (source.isEmpty() || suffix.equalsIgnoreCase(source) || suffix.length() <= 36) {
                    if (source.isEmpty()) source = suffix;
                    title = title.substring(0, last).trim();
                }
            }
            if (title.length() < 12) continue;

            String prefix = title.substring(0, Math.min(title.length(), 44)).toLowerCase(Locale.US);
            String summary;
            if (rawDesc.isEmpty() || rawDesc.toLowerCase(Locale.US).contains(prefix) || rawDesc.length() < 28) {
                summary = "Reported live by " + (source.isEmpty() ? "Global Wire" : source) + ". Tap through to open full original coverage.";
            } else {
                summary = rawDesc.length() > 220 ? rawDesc.substring(0, 217).trim() + "…" : rawDesc;
            }

            long pubMs = parsePubDateMs(pubDate);
            JSONObject obj = new JSONObject();
            obj.put("id", sectionId + "-apk-" + (idx++) + "-" + Long.toString(stamp, 36));
            obj.put("title", title);
            obj.put("summary", summary);
            obj.put("source", source.isEmpty() ? "Live Wire" : source);
            obj.put("region", "india".equals(sectionId) ? "India" : "Global");
            obj.put("publishedMs", pubMs);
            obj.put("time", formatRelative(pubMs));
            obj.put("url", link.isEmpty() ? "#" : link);
            obj.put("isLive", true);

            String t = title.toLowerCase(Locale.US);
            if ("games".equals(sectionId)) {
                boolean isSports = t.matches(".*(cricket|t20|odi|test|ipl|match|wicket|captain|football|soccer|fifa|nba|tennis|chess|kohli|rohit|iyer|mandhana|bcci|goal|cup).*");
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
                boolean isDom = t.matches(".*(india|modi|parliament|congress|bjp|aap|delhi|punjab|election|poll|minister|court|opposition).*");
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
