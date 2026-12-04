package br.com.hortifruti.gestao;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import android.webkit.CookieManager;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.NumberFormat;
import java.util.Locale;

/**
 * Fica ligado em segundo plano ouvindo o servidor da loja (/api/eventos).
 * Quando chega pedido do WhatsApp, mostra uma notificação que toca o alarme até alguém abrir.
 */
public class AvisosService extends Service {
    private static final String CANAL_PEDIDOS = "pedidos_v1", CANAL_FIXO = "servico";
    private volatile boolean rodando;
    private volatile String url, cookie;
    private volatile HttpURLConnection conexao;
    private Thread thread;
    private int idNotif = 100;

    @Override
    public void onCreate() {
        super.onCreate();
        criarCanais();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String u = intent != null ? intent.getStringExtra("url") : null;
        if (u == null || u.isEmpty()) u = getSharedPreferences("hg", MODE_PRIVATE).getString("url", "");
        if (u.isEmpty()) { stopSelf(); return START_NOT_STICKY; }
        url = u;
        try { cookie = CookieManager.getInstance().getCookie(u); } catch (Exception e) { cookie = null; }

        Notification fixa = base(CANAL_FIXO)
                .setContentTitle("Avisos de pedidos ligados")
                .setContentText("Você será avisado quando chegar pedido pelo WhatsApp.")
                .setOngoing(true)
                .build();
        try {
            if (Build.VERSION.SDK_INT >= 34) startForeground(1, fixa, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            else if (Build.VERSION.SDK_INT >= 29) startForeground(1, fixa, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            else startForeground(1, fixa);
        } catch (Exception e) {
            // O Android não deixou ligar agora (por exemplo, reiniciado em segundo plano): volta quando o app abrir.
            stopSelf();
            return START_NOT_STICKY;
        }

        // Reconecta já com o cookie novo (por exemplo, depois de entrar com outro usuário).
        HttpURLConnection c = conexao;
        if (c != null) c.disconnect();
        if (thread == null || !thread.isAlive()) {
            rodando = true;
            thread = new Thread(this::ouvir, "avisos");
            thread.start();
        }
        return START_STICKY;
    }

    private void ouvir() {
        long espera = 3000;
        while (rodando) {
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(url + "/api/eventos").openConnection();
                conexao = c;
                c.setConnectTimeout(15000);
                c.setReadTimeout(80000); // o servidor manda sinal de vida a cada 25 s
                c.setRequestProperty("Accept", "text/event-stream");
                c.setRequestProperty("User-Agent", "HortifrutiApp/1.0 avisos");
                if (cookie != null) c.setRequestProperty("Cookie", cookie);
                int st = c.getResponseCode();
                if (st == 401) { // sessão encerrada: os avisos voltam quando alguém entrar de novo no app
                    rodando = false;
                    stopSelf();
                    return;
                }
                if (st != 200) throw new Exception("HTTP " + st);
                espera = 3000;
                BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8));
                String linha;
                while (rodando && (linha = r.readLine()) != null) {
                    if (linha.startsWith("data: ")) tratar(linha.substring(6));
                }
            } catch (Exception e) {
                // sem rede, servidor desligado ou Tailscale desconectado: tenta de novo
            } finally {
                HttpURLConnection c = conexao;
                if (c != null) c.disconnect();
            }
            if (!rodando) break;
            try { Thread.sleep(espera); } catch (InterruptedException e) { break; }
            espera = Math.min(espera * 2, 60000);
        }
    }

    private void tratar(String json) {
        try {
            JSONObject o = new JSONObject(json);
            String t = o.optString("t");
            if (MainActivity.visivel) return; // com o app aberto, a própria tela já toca
            if ("pedido_novo".equals(t)) {
                String total = NumberFormat.getCurrencyInstance(new Locale("pt", "BR")).format(o.optDouble("total", 0));
                avisar("Novo pedido nº " + o.optInt("num") + " pelo WhatsApp", o.optString("nome") + " – " + total);
            } else if ("atendente".equals(t)) {
                avisar("Cliente quer falar com atendente", o.optString("nome") + " pediu atendimento no WhatsApp");
            }
        } catch (Exception e) { /* mensagem que não é aviso */ }
    }

    private void avisar(String titulo, String texto) {
        Intent abrir = new Intent(this, MainActivity.class).putExtra("abrir", "pedidos").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 1, abrir, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = base(CANAL_PEDIDOS)
                .setContentTitle(titulo)
                .setContentText(texto)
                .setContentIntent(pi)
                .setAutoCancel(true)
                .setCategory(Notification.CATEGORY_ALARM)
                .build();
        n.flags |= Notification.FLAG_INSISTENT; // toca sem parar até alguém abrir a notificação
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) nm.notify(idNotif++, n);
    }

    private Notification.Builder base(String canal) {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, canal) : new Notification.Builder(this);
        b.setSmallIcon(R.drawable.ic_notif).setColor(0xFF1D7A3C);
        if (Build.VERSION.SDK_INT < 26) {
            if (CANAL_PEDIDOS.equals(canal)) {
                b.setPriority(Notification.PRIORITY_MAX).setSound(somAlarme()).setVibrate(new long[]{0, 500, 200, 500, 200, 500});
            } else b.setPriority(Notification.PRIORITY_MIN);
        }
        return b;
    }

    private Uri somAlarme() { return Uri.parse("android.resource://" + getPackageName() + "/" + R.raw.alarme); }

    private void criarCanais() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        NotificationChannel p = new NotificationChannel(CANAL_PEDIDOS, "Pedidos do WhatsApp", NotificationManager.IMPORTANCE_HIGH);
        p.setDescription("Toca quando chega pedido novo ou cliente chama atendente");
        p.setSound(somAlarme(), new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        p.enableVibration(true);
        p.setVibrationPattern(new long[]{0, 500, 200, 500, 200, 500});
        p.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        NotificationChannel f = new NotificationChannel(CANAL_FIXO, "Serviço de avisos", NotificationManager.IMPORTANCE_MIN);
        f.setShowBadge(false);
        nm.createNotificationChannel(p);
        nm.createNotificationChannel(f);
    }

    @Override
    public void onDestroy() {
        rodando = false;
        HttpURLConnection c = conexao;
        if (c != null) new Thread(c::disconnect).start();
        if (thread != null) thread.interrupt();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent i) { return null; }
}
