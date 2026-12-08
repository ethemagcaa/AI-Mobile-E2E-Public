# Hybrid Android WebView DOM & Chrome DevTools Protocol (CDP) Entegrasyon Planı

## 1. Genel Mimari ve Amaç

Modern Android uygulamalarında formlar, sözleşmeler, 3D/animasyonlu kartlar veya onay pencereleri `android.webkit.WebView` içinde HTML/CSS/JS olarak render edilmektedir. Android `uiautomator` erişilebilirlik ağacı (Accessibility Tree), WebView içeriğini varsayılan olarak tek bir opak `<node class="android.webkit.WebView" bounds="[x1,y1][x2,y2]"/>` olarak görür ve DOM alt ağacını dışarı vermez.

Bu doküman, AI Mobile Test Studio'nun gelecekteki fazında **Chrome DevTools Protocol (CDP)** veya **Chromedriver** üzerinden WebView DOM hiyerarşisini doğrudan okuyup ekran koordinatlarına dönüştürme mimarisini tanımlar.

---

## 2. DevTools Socket Keşfi

Android üzerinde WebView hata ayıklaması (`setWebContentsDebuggingEnabled(true)`) açık olan uygulamalar, `/proc/net/unix` altında unix domain socket açar.

### Keşif Komutu:
```bash
adb -s <deviceId> shell "cat /proc/net/unix | grep webview_devtools"
```

### Örnek Çıktı:
```text
0000000000000000: 00000002 00000000 00010000 0001 01 138710589 @webview_devtools_remote_11257
0000000000000000: 00000002 00000000 00010000 0001 01 136269922 @webview_devtools_remote_15543
```
Buradaki `@webview_devtools_remote_<PID>` değeri, hedef uygulamanın process ID'sini temsil eder.

---

## 3. Port Yönlendirme (ADB Port Forwarding)

Studio Rust backend'i, tespit edilen PID için yerel bir TCP portu (ör. `9222`) açar:

```bash
adb -s <deviceId> forward tcp:9222 localabstract:webview_devtools_remote_<PID>
```

---

## 4. Sayfa ve Oturum Keşfi (HTTP JSON API)

Yönlendirilen port üzerinden aktif sayfa listesi ve WebSocket uç noktaları çekilir:

```http
GET http://127.0.0.1:9222/json/list
```

### Örnek Yanıt:
```json
[
  {
    "description": "",
    "devtoolsFrontendUrl": "/devtools/inspector.html?ws=127.0.0.1:9222/devtools/page/D234...",
    "id": "D234A567",
    "title": "Telefon Numaranızı Paylaşın",
    "type": "page",
    "url": "https://m.example.com/checkout/form",
    "webSocketDebuggerUrl": "ws://127.0.0.1:9222/devtools/page/D234A567"
  }
]
```

---

## 5. Chrome DevTools Protocol (CDP) WebSocket İletişimi

Studio backend'i `webSocketDebuggerUrl` adresine bağlanarak DOM ve layout sorguları yapar:

1. **DOM Ağacını Çekme**:
   ```json
   { "id": 1, "method": "DOM.getDocument", "params": { "depth": -1, "pierce": true } }
   ```
2. **Eleman Bounding Box Alma**:
   ```json
   { "id": 2, "method": "DOM.getBoxModel", "params": { "nodeId": 42 } }
   ```
3. **Sayfa Ölçek Faktörü ve Viewport Bilgisi**:
   ```json
   {
     "id": 3,
     "method": "Runtime.evaluate",
     "params": {
       "expression": "({ dpr: window.devicePixelRatio, scrollX: window.scrollX, scrollY: window.scrollY, innerWidth: window.innerWidth, innerHeight: window.innerHeight })",
       "returnByValue": true
     }
   }
   ```

---

## 6. Koordinat Dönüşüm Formülü (DOM $\rightarrow$ Android Ekranı)

WebView DOM elemanının istemci koordinatları $[x_{dom}, y_{dom}, w_{dom}, h_{dom}]$, Android cihazının fiziksel piksel koordinatlarına şu formülle dönüştürülür:

$$\text{screen\_x1} = \text{webview\_bounds.x1} + (x_{dom} - \text{scrollX}) \times \text{dpr}$$
$$\text{screen\_y1} = \text{webview\_bounds.y1} + (y_{dom} - \text{scrollY}) \times \text{dpr}$$
$$\text{screen\_x2} = \text{screen\_x1} + (w_{dom} \times \text{dpr})$$
$$\text{screen\_y2} = \text{screen\_y1} + (h_{dom} \times \text{dpr})$$

Burada:
- `webview_bounds`: Android uiautomator'dan elde edilen WebView bileşeninin cihazdaki sınırları (`[0, 238, 1080, 2205]`).
- `dpr`: Sayfanın `window.devicePixelRatio` değeri (ör. Samsung Galaxy A54 için `2.625` veya `3.0`).
- `scrollX`, `scrollY`: Sayfanın o anki kaydırma ofseti.

---

## 7. Yaşam Döngüsü ve Temizlik

1. İnceleme tamamlandığında veya cihaz bağlantısı kesildiğinde port yönlendirmesi kaldırılır:
   ```bash
   adb -s <deviceId> forward --remove tcp:9222
   ```
2. WebSocket bağlantısı güvenli bir şekilde kapatılır.
3. DOM extraction başarısız olursa (ör. release derlemede debug portu kapalıysa), sistem otomatik ve şeffaf olarak **Faz 2.2 Visual Resolution (Gemini Multimodal)** son çare mekanizmasını kullanmaya devam eder.
