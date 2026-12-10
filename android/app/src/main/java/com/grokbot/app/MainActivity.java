package com.grokbot.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.text.InputType;
import android.view.Menu;
import android.view.MenuItem;
import android.view.ViewGroup;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;

/**
 * Thin wrapper around the Grokbot web app.
 *
 * The app itself runs on your computer or server; this opens it. On first launch
 * you enter the address (for example http://192.168.1.20:8787), and you can change
 * it any time from the menu.
 */
public class MainActivity extends Activity {
  private static final String PREFS = "grokbot";
  private static final String KEY_URL = "server_url";

  private WebView web;
  private SharedPreferences prefs;

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    prefs = getSharedPreferences(PREFS, MODE_PRIVATE);

    web = new WebView(this);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    web.setWebViewClient(new WebViewClient());
    setContentView(web, new ViewGroup.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

    String url = prefs.getString(KEY_URL, null);
    if (url == null) askUrl();
    else web.loadUrl(url);
  }

  private void askUrl() {
    EditText input = new EditText(this);
    input.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
    input.setHint("http://192.168.1.20:8787");
    String current = prefs.getString(KEY_URL, "");
    input.setText(current);

    new AlertDialog.Builder(this)
        .setTitle("Connect to Grokbot")
        .setMessage("Enter the address of the computer running Grokbot.")
        .setView(input)
        .setPositiveButton("Open", (d, w) -> {
          String url = input.getText().toString().trim();
          if (!url.startsWith("http")) url = "http://" + url;
          if (!url.endsWith("/")) url = url + "/";
          prefs.edit().putString(KEY_URL, url).apply();
          web.loadUrl(url);
        })
        .setCancelable(false)
        .show();
  }

  @Override
  public boolean onCreateOptionsMenu(Menu menu) {
    menu.add(0, 1, 0, "Change server");
    menu.add(0, 2, 1, "Reload");
    return true;
  }

  @Override
  public boolean onOptionsItemSelected(MenuItem item) {
    if (item.getItemId() == 1) {
      askUrl();
      return true;
    }
    if (item.getItemId() == 2) {
      web.reload();
      return true;
    }
    return super.onOptionsItemSelected(item);
  }

  @Override
  public void onBackPressed() {
    if (web.canGoBack()) web.goBack();
    else super.onBackPressed();
  }
}
