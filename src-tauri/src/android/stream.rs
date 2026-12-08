use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::AsyncReadExt;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{broadcast, Mutex};
use tokio_tungstenite::tungstenite::Message;

use super::adb::AdbClient;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "UPPERCASE")]
pub enum StreamState {
    Connecting,
    Live,
    Reconnecting,
    Stopped,
    Error,
    Fallback,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamInfo {
    pub device_id: String,
    pub ws_url: String,
    pub ws_port: u16,
    pub state: StreamState,
    pub width: u32,
    pub height: u32,
    pub bit_rate: u32,
    pub error_message: Option<String>,
}

pub struct ActiveStream {
    pub device_id: String,
    pub ws_port: u16,
    pub state: Arc<Mutex<StreamState>>,
    pub is_running: Arc<AtomicBool>,
    pub tx: broadcast::Sender<Vec<u8>>,
    pub stop_signal: Arc<AtomicBool>,
    pub width: u32,
    pub height: u32,
    pub bit_rate: u32,
    pub error_message: Arc<Mutex<Option<String>>>,
    pub adb_port: u16,
}

#[derive(Clone)]
pub struct ScreenStreamManager {
    streams: Arc<Mutex<HashMap<String, Arc<ActiveStream>>>>,
}

impl ScreenStreamManager {
    pub fn new() -> Self {
        Self {
            streams: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    fn find_server_jar() -> Result<PathBuf, String> {
        let candidates = [
            PathBuf::from("resources").join("scrcpy-server.jar"),
            PathBuf::from("src-tauri").join("resources").join("scrcpy-server.jar"),
        ];

        for candidate in &candidates {
            if candidate.exists() && candidate.is_file() {
                return Ok(candidate.clone());
            }
        }

        if let Ok(exe_path) = std::env::current_exe() {
            if let Some(parent) = exe_path.parent() {
                let p = parent.join("resources/scrcpy-server.jar");
                if p.exists() {
                    return Ok(p);
                }
            }
        }

        Err("scrcpy-server binary not found under resources/scrcpy-server.jar.".to_string())
    }

    /// Cihaz için yüksek performanslı scrcpy H.264 video akışını başlatır.
    pub async fn start_stream(
        &self,
        device_id: &str,
        requested_width: Option<u32>,
        _requested_height: Option<u32>,
        bit_rate: Option<u32>,
    ) -> Result<StreamInfo, String> {
        self.stop_stream(device_id).await;

        let adb = AdbClient::new()?;
        let adb_path = adb.adb_path_str();

        // 1. Push scrcpy-server to device
        let jar_path = Self::find_server_jar()?;
        let push_res = adb.execute_for_device(
            device_id,
            &["push", &jar_path.to_string_lossy(), "/data/local/tmp/scrcpy-server.jar"],
        );
        if let Err(e) = push_res {
            eprintln!("[ScreenStream] scrcpy-server push uyarısı: {}", e);
        }

        // 2. Bind local WebSocket listener
        let ws_listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| format!("WebSocket soket oluşturulamadı: {}", e))?;
        let ws_port = ws_listener.local_addr().map_err(|e| e.to_string())?.port();
        let ws_url = format!("ws://127.0.0.1:{}", ws_port);

        // 3. Bind temporary TCP listener for ADB tunnel forward port
        let adb_tunnel = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| format!("Tunnel portu alınamadı: {}", e))?;
        let adb_port = adb_tunnel.local_addr().map_err(|e| e.to_string())?.port();
        drop(adb_tunnel); // Free port for adb forward

        let scid = format!("{:08x}", adb_port);
        let scid_socket = format!("localabstract:scrcpy_{}", scid);
        let port_str = adb_port.to_string();

        // Setup ADB forward rule
        let _ = adb.execute_for_device(device_id, &["forward", "--remove", &format!("tcp:{}", port_str)]);
        adb.execute_for_device(device_id, &["forward", &format!("tcp:{}", port_str), &scid_socket])?;

        let width = requested_width.unwrap_or(1080);
        let height = 2400;
        let br = bit_rate.unwrap_or(6_000_000);

        let (tx, _rx) = broadcast::channel::<Vec<u8>>(512);
        let state = Arc::new(Mutex::new(StreamState::Connecting));
        let is_running = Arc::new(AtomicBool::new(true));
        let stop_signal = Arc::new(AtomicBool::new(false));
        let error_message = Arc::new(Mutex::new(None));

        let active_stream = Arc::new(ActiveStream {
            device_id: device_id.to_string(),
            ws_port,
            state: state.clone(),
            is_running: is_running.clone(),
            tx: tx.clone(),
            stop_signal: stop_signal.clone(),
            width,
            height,
            bit_rate: br,
            error_message: error_message.clone(),
            adb_port,
        });

        {
            let mut guard = self.streams.lock().await;
            guard.insert(device_id.to_string(), active_stream.clone());
        }

        // 4. WebSocket Server Task
        let ws_tx = tx.clone();
        let ws_stop = stop_signal.clone();
        let ws_state = state.clone();

        tokio::spawn(async move {
            while !ws_stop.load(Ordering::Relaxed) {
                tokio::select! {
                    accept_res = ws_listener.accept() => {
                        match accept_res {
                            Ok((stream, _addr)) => {
                                let mut client_rx = ws_tx.subscribe();
                                let client_stop = ws_stop.clone();
                                let client_state = ws_state.clone();

                                tokio::spawn(async move {
                                    if let Ok(mut ws_stream) = tokio_tungstenite::accept_async(stream).await {
                                        *client_state.lock().await = StreamState::Live;

                                        while !client_stop.load(Ordering::Relaxed) {
                                            tokio::select! {
                                                msg = client_rx.recv() => {
                                                    match msg {
                                                        Ok(data) => {
                                                            if ws_stream.send(Message::Binary(data.into())).await.is_err() {
                                                                break;
                                                            }
                                                        }
                                                        Err(broadcast::error::RecvError::Lagged(_)) => continue,
                                                        Err(_) => break,
                                                    }
                                                }
                                                incoming = ws_stream.next() => {
                                                    match incoming {
                                                        Some(Ok(Message::Close(_))) | None => break,
                                                        Some(Err(_)) => break,
                                                        _ => {}
                                                    }
                                                }
                                            }
                                        }
                                    }
                                });
                            }
                            Err(_) => break,
                        }
                    }
                    _ = tokio::time::sleep(Duration::from_millis(150)) => {
                        if ws_stop.load(Ordering::Relaxed) {
                            break;
                        }
                    }
                }
            }
        });

        // 5. Server Process & Video Socket Receiver Task
        let dev_id = device_id.to_string();
        let adb_bin = adb_path.clone();
        let stream_tx = tx.clone();
        let stream_stop = stop_signal.clone();
        let stream_state = state.clone();
        let stream_err = error_message.clone();

        tokio::spawn(async move {
            let max_size_arg = format!("max_size={}", width);
            let bit_rate_arg = format!("video_bit_rate={}", br);
            let scid_arg = format!("scid={}", scid);

            let mut server_cmd = tokio::process::Command::new(&adb_bin);
            server_cmd.args(&[
                "-s",
                &dev_id,
                "shell",
                "CLASSPATH=/data/local/tmp/scrcpy-server.jar",
                "app_process",
                "/",
                "com.genymobile.scrcpy.Server",
                "2.7",
                &scid_arg,
                "log_level=info",
                "audio=false",
                "control=false",
                &max_size_arg,
                &bit_rate_arg,
                "tunnel_forward=true",
            ]);
            server_cmd.stdout(Stdio::piped());
            server_cmd.stderr(Stdio::piped());

            #[cfg(target_os = "windows")]
            server_cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW

            match server_cmd.spawn() {
                Ok(mut child) => {
                    let target_addr = format!("127.0.0.1:{}", adb_port);
                    let mut sock_opt: Option<TcpStream> = None;

                    // Allow server 200ms to open listening abstract socket
                    tokio::time::sleep(Duration::from_millis(300)).await;

                    for _ in 0..50 {
                        if stream_stop.load(Ordering::Relaxed) {
                            break;
                        }
                        match TcpStream::connect(&target_addr).await {
                            Ok(s) => {
                                sock_opt = Some(s);
                                break;
                            }
                            Err(_) => {
                                tokio::time::sleep(Duration::from_millis(100)).await;
                            }
                        }
                    }

                    if let Some(mut socket) = sock_opt {
                        *stream_state.lock().await = StreamState::Live;

                        // 5.1 Read dummy byte (1 byte: 0x00)
                        let mut dummy_byte = [0u8; 1];
                        if socket.read_exact(&mut dummy_byte).await.is_ok() {
                            // 5.2 Read 64 bytes device name
                            let mut dev_name = [0u8; 64];
                            let _ = socket.read_exact(&mut dev_name).await;

                            // 5.3 Read 4 bytes codec + 4 bytes width + 4 bytes height = 12 bytes
                            let mut meta = [0u8; 12];
                            let _ = socket.read_exact(&mut meta).await;

                            // 5.4 Read video packets: 8 bytes PTS + 4 bytes size + payload
                            let mut header_buf = [0u8; 12];

                            while !stream_stop.load(Ordering::Relaxed) {
                                match socket.read_exact(&mut header_buf).await {
                                    Ok(_) => {
                                        let packet_size = u32::from_be_bytes([
                                            header_buf[8],
                                            header_buf[9],
                                            header_buf[10],
                                            header_buf[11],
                                        ]) as usize;

                                        if packet_size > 0 && packet_size < 10_000_000 {
                                            let mut payload = vec![0u8; packet_size];
                                            if socket.read_exact(&mut payload).await.is_ok() {
                                                let _ = stream_tx.send(payload);
                                            } else {
                                                break;
                                            }
                                        }
                                    }
                                    Err(_) => break,
                                }
                            }
                        }
                    } else {
                        *stream_state.lock().await = StreamState::Fallback;
                        *stream_err.lock().await = Some("Video soketine bağlanılamadı.".to_string());
                    }

                    let _ = child.kill().await;
                }
                Err(e) => {
                    *stream_state.lock().await = StreamState::Fallback;
                    *stream_err.lock().await = Some(format!("scrcpy-server başlatılamadı: {}", e));
                }
            }

            // Cleanup forward rule
            let mut remove_cmd = tokio::process::Command::new(&adb_bin);
            remove_cmd.args(&["-s", &dev_id, "forward", "--remove", &format!("tcp:{}", port_str)]);
            #[cfg(target_os = "windows")]
            remove_cmd.creation_flags(0x08000000);
            let _ = remove_cmd.output().await;

            *stream_state.lock().await = StreamState::Stopped;
        });

        Ok(StreamInfo {
            device_id: device_id.to_string(),
            ws_url,
            ws_port,
            state: StreamState::Connecting,
            width,
            height,
            bit_rate: br,
            error_message: None,
        })
    }

    /// Belirtilen cihazın canlı yayınını durdurur.
    pub async fn stop_stream(&self, device_id: &str) {
        let mut guard = self.streams.lock().await;
        if let Some(stream) = guard.remove(device_id) {
            stream.stop_signal.store(true, Ordering::Relaxed);
            stream.is_running.store(false, Ordering::Relaxed);
            *stream.state.lock().await = StreamState::Stopped;

            if let Ok(adb) = AdbClient::new() {
                let _ = adb.execute_for_device(
                    device_id,
                    &["forward", "--remove", &format!("tcp:{}", stream.adb_port)],
                );
            }
        }
    }

    /// Tüm aktif yayınları durdurur.
    pub async fn stop_all(&self) {
        let mut guard = self.streams.lock().await;
        for (_, stream) in guard.drain() {
            stream.stop_signal.store(true, Ordering::Relaxed);
            stream.is_running.store(false, Ordering::Relaxed);
        }
    }

    /// Belirtilen cihazın güncel yayın durumunu sorgular.
    pub async fn get_stream_info(&self, device_id: &str) -> Option<StreamInfo> {
        let guard = self.streams.lock().await;
        if let Some(stream) = guard.get(device_id) {
            let state = stream.state.lock().await.clone();
            let err = stream.error_message.lock().await.clone();
            Some(StreamInfo {
                device_id: device_id.to_string(),
                ws_url: format!("ws://127.0.0.1:{}", stream.ws_port),
                ws_port: stream.ws_port,
                state,
                width: stream.width,
                height: stream.height,
                bit_rate: stream.bit_rate,
                error_message: err,
            })
        } else {
            None
        }
    }
}
