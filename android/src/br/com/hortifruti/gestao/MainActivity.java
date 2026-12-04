package br.com.hortifruti.gestao;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import android.util.Base64;
import android.graphics.Insets;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.OutputStream;

/** Tela do app: mostra o sistema do servidor da loja numa WebView, com recursos do celular. */
public class MainActivity extends Activity {
    static volatile boolean visivel = false;

    private static final int REQ_FOTO = 1, REQ_SALVAR = 2, REQ_NOTIF = 3;
    private static final String CONFIG = "file:///android_asset/config.html";

    private WebView web;
    private SharedPreferences prefs;
    private ValueCallback<Uri[]> escolhaArquivo;
    private byte[] arquivoPendente;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        prefs = getSharedPreferences("hg", MODE_PRIVATE);
        web = new WebView(this);
        // Fundo verde atrás da barra de status; no Android 15 a tela vai até as bordas, então
        // o conteúdo ganha espaço para não ficar embaixo das barras nem do teclado.
        FrameLayout raiz = new FrameLayout(this);
        raiz.setBackgroundColor(0xFF1D7A3C);
        raiz.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(raiz);
        getWindow().setStatusBarColor(0xFF1D7A3C);
        if (Build.VERSION.SDK_INT >= 35) {
            raiz.setOnApplyWindowInsetsListener((v, ins) -> {
                Insets i = ins.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            });
        }

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false); // o alarme de pedido toca sem precisar tocar na tela
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setUserAgentString(s.getUserAgentString() + " HortifrutiApp/1.0");
        CookieManager.getInstance().setAcceptCookie(true);

        web.addJavascriptInterface(new Ponte(), "HGApp");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if ("hgapp".equals(u.getScheme())) { abrirConfig(); return true; }
                if ("file".equals(u.getScheme())) return false;
                Uri srv = Uri.parse(servidor());
                if (srv.getHost() != null && srv.getHost().equalsIgnoreCase(u.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception e) { /* sem navegador */ }
                return true;
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) {
                    v.loadUrl("file:///android_asset/erro.html?m=" + Uri.encode(String.valueOf(e.getDescription())) + "&s=" + Uri.encode(servidor()));
                }
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (escolhaArquivo != null) escolhaArquivo.onReceiveValue(null);
                escolhaArquivo = cb;
                try { startActivityForResult(p.createIntent(), REQ_FOTO); }
                catch (Exception e) { escolhaArquivo = null; return false; }
                return true;
            }
        });

        if (b != null) web.restoreState(b);
        else abrirInicio(getIntent());
    }

    private String servidor() { return prefs.getString("url", ""); }

    private void abrirConfig() { web.loadUrl(CONFIG); }

    private void abrirInicio(Intent i) {
        String url = servidor();
        if (url.isEmpty()) { abrirConfig(); return; }
        String aba = i != null ? i.getStringExtra("abrir") : null;
        web.loadUrl(url + (aba != null ? "/#" + aba : "/"));
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (i != null && i.getStringExtra("abrir") != null && web.getUrl() != null && web.getUrl().startsWith(servidor()) && !servidor().isEmpty()) {
            web.evaluateJavascript("location.hash='#" + i.getStringExtra("abrir").replaceAll("[^a-z]", "") + "'", null);
        } else abrirInicio(i);
    }

    @Override protected void onSaveInstanceState(Bundle b) { super.onSaveInstanceState(b); web.saveState(b); }
    @Override protected void onResume() { super.onResume(); visivel = true; web.onResume(); }
    @Override protected void onPause() { visivel = false; web.onPause(); CookieManager.getInstance().flush(); super.onPause(); }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == REQ_FOTO) {
            if (escolhaArquivo != null) escolhaArquivo.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data));
            escolhaArquivo = null;
        } else if (req == REQ_SALVAR) {
            if (res == RESULT_OK && data != null && data.getData() != null && arquivoPendente != null) {
                try (OutputStream o = getContentResolver().openOutputStream(data.getData())) {
                    o.write(arquivoPendente);
                    Toast.makeText(this, "Arquivo salvo", Toast.LENGTH_SHORT).show();
                } catch (Exception e) {
                    Toast.makeText(this, "Não foi possível salvar o arquivo", Toast.LENGTH_LONG).show();
                }
            }
            arquivoPendente = null;
        }
        super.onActivityResult(req, res, data);
    }

    private void ligarAvisos() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
        }
        Intent s = new Intent(this, AvisosService.class).putExtra("url", servidor());
        try {
            if (Build.VERSION.SDK_INT >= 26) startForegroundService(s); else startService(s);
        } catch (Exception e) { /* tenta de novo na próxima abertura */ }
        // Pede uma vez para o Android não desligar os avisos para economizar bateria.
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (!prefs.getBoolean("pediuBateria", false) && pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName())) {
            prefs.edit().putBoolean("pediuBateria", true).apply();
            try { startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()))); }
            catch (Exception e) { /* aparelho sem essa tela */ }
        }
    }

    /** Funções do celular que a página do sistema pode chamar (window.HGApp). */
    private class Ponte {
        @JavascriptInterface
        public String servidor() { return MainActivity.this.servidor(); }

        @JavascriptInterface
        public void salvarServidor(String endereco) {
            String u = endereco == null ? "" : endereco.trim().replaceAll("/+$", "");
            if (u.isEmpty()) return;
            if (!u.matches("(?i)^https?://.*")) u = "http://" + u;
            Uri p = Uri.parse(u);
            if (p.getPort() == -1 && "http".equalsIgnoreCase(p.getScheme())) u = u + ":8080";
            prefs.edit().putString("url", u).apply();
            final String fim = u;
            runOnUiThread(() -> { web.clearHistory(); web.loadUrl(fim + "/"); });
        }

        @JavascriptInterface
        public void trocarServidor() { runOnUiThread(MainActivity.this::abrirConfig); }

        @JavascriptInterface
        public void tentarDeNovo() { runOnUiThread(() -> abrirInicio(null)); }

        @JavascriptInterface
        public void salvarArquivo(String nome, String tipo, String base64) {
            arquivoPendente = Base64.decode(base64, Base64.DEFAULT);
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                String mime = tipo == null ? "" : tipo.split(";")[0].trim();
                i.setType(mime.isEmpty() ? "application/octet-stream" : mime);
                i.putExtra(Intent.EXTRA_TITLE, nome);
                try { startActivityForResult(i, REQ_SALVAR); }
                catch (Exception e) { Toast.makeText(MainActivity.this, "Este aparelho não permite salvar arquivos", Toast.LENGTH_LONG).show(); }
            });
        }

        @JavascriptInterface
        public void vibrar(int ms) {
            Vibrator v = (Vibrator) getSystemService(VIBRATOR_SERVICE);
            if (v == null) return;
            long[] padrao = {0, 400, 150, 400, 150, Math.max(100, Math.min(ms, 2000))};
            if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createWaveform(padrao, -1));
            else v.vibrate(padrao, -1);
        }

        @JavascriptInterface
        public void telaLigada(boolean ligada) {
            runOnUiThread(() -> {
                if (ligada) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        @JavascriptInterface
        public void sessaoAtiva() { runOnUiThread(MainActivity.this::ligarAvisos); }

        @JavascriptInterface
        public void sessaoEncerrada() { runOnUiThread(() -> stopService(new Intent(MainActivity.this, AvisosService.class))); }
    }
}
