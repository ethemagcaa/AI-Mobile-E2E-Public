use regex::Regex;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::Mutex;

use super::adb::AdbClient;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "UPPERCASE")]
pub enum ElementRole {
    Button,
    Text,
    Input,
    Image,
    ImageButton,
    Checkbox,
    Switch,
    List,
    ScrollContainer,
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UIElement {
    pub id: String,
    pub text: String,
    pub content_description: String,
    pub resource_id: String,
    pub class_name: String,
    pub package_name: String,
    pub clickable: bool,
    pub enabled: bool,
    pub focusable: bool,
    pub focused: bool,
    pub scrollable: bool,
    pub selected: bool,
    pub checked: bool,
    pub bounds: [u32; 4], // [x1, y1, x2, y2]
    pub center_x: u32,
    pub center_y: u32,
    pub visible: bool,
    pub role: ElementRole,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenModel {
    pub device_id: String,
    pub package_name: String,
    pub screen_width: u32,
    pub screen_height: u32,
    pub timestamp: u64,
    pub element_count: usize,
    pub clickable_element_count: usize,
    pub scrollable_element_count: usize,
    pub raw_xml: String,
    pub xml_size_bytes: usize,
    pub xml_hash: String,
    pub elements: Vec<UIElement>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ElementMatchResult {
    pub element: UIElement,
    pub match_reason: String,
    pub confidence_score: u32,
}

#[derive(Clone)]
pub struct ScreenInspector {
    last_screens: Arc<Mutex<std::collections::HashMap<String, ScreenModel>>>,
}

impl ScreenInspector {
    pub fn new() -> Self {
        Self {
            last_screens: Arc::new(Mutex::new(std::collections::HashMap::new())),
        }
    }

    /// Android className'ini kavramsal Role'e normalize eder.
    pub fn normalize_role(class_name: &str, clickable: bool, scrollable: bool) -> ElementRole {
        let lower = class_name.to_lowercase();

        if lower.contains("edittext") || lower.contains("autocomplete") {
            ElementRole::Input
        } else if lower.contains("imagebutton") {
            ElementRole::ImageButton
        } else if lower.contains("checkbox") || lower.contains("radiobutton") {
            ElementRole::Checkbox
        } else if lower.contains("switch") || lower.contains("toggle") {
            ElementRole::Switch
        } else if lower.contains("button") || (clickable && (lower.contains("view") || lower.contains("layout"))) {
            ElementRole::Button
        } else if lower.contains("image") {
            ElementRole::Image
        } else if lower.contains("textview") {
            if clickable {
                ElementRole::Button
            } else {
                ElementRole::Text
            }
        } else if lower.contains("listview") || lower.contains("recyclerview") || lower.contains("gridview") {
            ElementRole::List
        } else if scrollable || lower.contains("scrollview") || lower.contains("viewpager") {
            ElementRole::ScrollContainer
        } else {
            ElementRole::Unknown
        }
    }

    /// Bounds formatını "[x1,y1][x2,y2]" -> [x1, y1, x2, y2] olarak ayrıştırır.
    pub fn parse_bounds(bounds_str: &str) -> [u32; 4] {
        let re = Regex::new(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]").unwrap();
        if let Some(caps) = re.captures(bounds_str) {
            let x1 = caps[1].parse().unwrap_or(0);
            let y1 = caps[2].parse().unwrap_or(0);
            let x2 = caps[3].parse().unwrap_or(0);
            let y2 = caps[4].parse().unwrap_or(0);
            return [x1, y1, x2, y2];
        }
        [0, 0, 0, 0]
    }

    pub fn compute_hash(content: &str) -> String {
        let mut hash: i32 = 0;
        for ch in content.chars() {
            let val = ch as u32 as i32;
            hash = hash.wrapping_shl(5).wrapping_sub(hash).wrapping_add(val);
        }
        format!("{:08x}", hash as u32)
    }

    /// Cihazdan UIAutomator XML hiyerarşisini çeker ve taze ScreenModel'e dönüştürür.
    /// Asla bayat / eski bir model döndürmez; başarısızlık durumunda 3 farklı stratejiyle yeniden dener.
    pub async fn inspect_screen(&self, device_id: &str) -> Result<ScreenModel, String> {
        let adb = AdbClient::new()?;
        let mut last_err = String::new();

        println!("[SCREEN_INSPECTOR] INSPECT_START for device: {}", device_id);

        for attempt in 1..=3 {
            let ts = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis();

            // Stratejiler:
            // 1. Standart dump -> /sdcard/window_dump_{ts}.xml
            // 2. Compressed dump -> /sdcard/window_dump_{ts}.xml (idle-state timeout'larını aşar)
            // 3. Standart dump -> /data/local/tmp/dump_{ts}.xml
            let target_path = if attempt <= 2 {
                format!("/sdcard/window_dump_{}.xml", ts)
            } else {
                format!("/data/local/tmp/dump_{}.xml", ts)
            };

            // Önceki geçici hedefi sil
            let _ = adb.execute_detailed_for_device(device_id, &["shell", "rm", "-f", &target_path]);

            let dump_res = if attempt == 2 {
                println!("[SCREEN_INSPECTOR] [Attempt {}] Running uiautomator dump --compressed {}", attempt, target_path);
                adb.execute_detailed_for_device(device_id, &["shell", "uiautomator", "dump", "--compressed", &target_path])
            } else {
                println!("[SCREEN_INSPECTOR] [Attempt {}] Running uiautomator dump {}", attempt, target_path);
                adb.execute_detailed_for_device(device_id, &["shell", "uiautomator", "dump", &target_path])
            };

            let dump_res = match dump_res {
                Ok(r) => r,
                Err(e) => {
                    last_err = format!("ADB komut hatası: {}", e);
                    tokio::time::sleep(tokio::time::Duration::from_millis(200)).await;
                    continue;
                }
            };

            println!(
                "[SCREEN_INSPECTOR] [Attempt {}] exit_code={} stdout='{}' stderr='{}'",
                attempt, dump_res.exit_code, dump_res.stdout, dump_res.stderr
            );

            // Dosya içeriğini oku
            let cat_res = adb.execute_detailed_for_device(device_id, &["shell", "cat", &target_path]);
            // Okunduktan hemen sonra cihazdan temizle
            let _ = adb.execute_detailed_for_device(device_id, &["shell", "rm", "-f", &target_path]);

            let raw_content = match cat_res {
                Ok(r) if !r.stdout.is_empty() => r.stdout,
                _ => {
                    last_err = format!(
                        "Dump dosyası okunamadı veya 0 byte (stdout='{}', stderr='{}')",
                        dump_res.stdout, dump_res.stderr
                    );
                    tokio::time::sleep(tokio::time::Duration::from_millis(200)).await;
                    continue;
                }
            };

            let xml_start = raw_content.find("<?xml").or_else(|| raw_content.find("<hierarchy"));
            let raw_xml = match xml_start {
                Some(idx) => &raw_content[idx..],
                None => {
                    last_err = format!("Geçersiz XML başlığı: {}", raw_content.chars().take(200).collect::<String>());
                    tokio::time::sleep(tokio::time::Duration::from_millis(200)).await;
                    continue;
                }
            };

            if raw_xml.len() < 50 {
                last_err = format!("Dump XML çok kısa (uzunluk={})", raw_xml.len());
                tokio::time::sleep(tokio::time::Duration::from_millis(200)).await;
                continue;
            }

            // Başarıyla taze XML alındı -> ayrıştır
            let mut screen = self.parse_xml_hierarchy(device_id, raw_xml)?;

            // Tembel WebView Kontrolü: WebView içi ilk dump'ta boşsa (~600ms sonra dolduruluyorsa)
            // Sadece bu durumda tek seferlik ~600ms bekleyip taze dump al
            if attempt == 1 {
                let has_lazy_webview = screen.elements.iter().any(|el| {
                    let cls = el.class_name.to_lowercase();
                    (cls.contains("webview") || cls.contains("webkit") || cls.contains("customtabs")) && {
                        let [x1, y1, x2, y2] = el.bounds;
                        let enclosed_count = screen.elements.iter().filter(|other| {
                            other.id != el.id &&
                            other.bounds[0] >= x1.saturating_sub(10) &&
                            other.bounds[1] >= y1.saturating_sub(10) &&
                            other.bounds[2] <= x2 + 10 &&
                            other.bounds[3] <= y2 + 10
                        }).count();
                        enclosed_count <= 2
                    }
                });

                if has_lazy_webview {
                    println!("[SCREEN_INSPECTOR] Lazy/Empty WebView detected (enclosed count <= 2). Waiting 600ms for hierarchy to populate...");
                    tokio::time::sleep(tokio::time::Duration::from_millis(600)).await;

                    let re_ts = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .unwrap_or_default()
                        .as_millis();
                    let re_target = format!("/sdcard/window_dump_{}.xml", re_ts);
                    let _ = adb.execute_detailed_for_device(device_id, &["shell", "rm", "-f", &re_target]);
                    if let Ok(re_dump) = adb.execute_detailed_for_device(device_id, &["shell", "uiautomator", "dump", &re_target]) {
                        if re_dump.exit_code == 0 {
                            if let Ok(re_cat) = adb.execute_detailed_for_device(device_id, &["shell", "cat", &re_target]) {
                                let _ = adb.execute_detailed_for_device(device_id, &["shell", "rm", "-f", &re_target]);
                                if let Some(idx) = re_cat.stdout.find("<?xml").or_else(|| re_cat.stdout.find("<hierarchy")) {
                                    let re_xml = &re_cat.stdout[idx..];
                                    if let Ok(re_screen) = self.parse_xml_hierarchy(device_id, re_xml) {
                                        if re_screen.element_count > screen.element_count {
                                            println!(
                                                "[SCREEN_INSPECTOR] Lazy WebView populated successfully! Element count: {} -> {}",
                                                screen.element_count, re_screen.element_count
                                            );
                                            screen = re_screen;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            println!(
                "[SCREEN_INSPECTOR] UI_HIERARCHY_CAPTURED (Attempt {}): {} elements, size={}B, hash=#{}, pkg={}",
                attempt, screen.element_count, screen.xml_size_bytes, screen.xml_hash, screen.package_name
            );

            // Cache'i güncelle
            let mut guard = self.last_screens.lock().await;
            guard.insert(device_id.to_string(), screen.clone());

            return Ok(screen);
        }

        Err(format!(
            "UIAUTOMATOR_DUMP_FAILED: 3 deneme sonrasında cihazdan taze ekran hiyerarşisi alınamadı. Hata: {}",
            last_err
        ))
    }

    /// XML içeriğini roxmltree ile parse eder ve normalize UIElement listesini üretir.
    pub fn parse_xml_hierarchy(&self, device_id: &str, xml_str: &str) -> Result<ScreenModel, String> {
        let doc = roxmltree::Document::parse(xml_str)
            .map_err(|e| format!("UIAutomator XML ayrıştırma hatası: {}", e))?;

        let mut elements = Vec::new();
        let mut element_idx = 0;
        let mut top_package = String::new();
        let mut max_x2 = 1080u32;
        let mut max_y2 = 2400u32;

        for node in doc.descendants() {
            if node.tag_name().name() == "node" {
                let text = node.attribute("text").unwrap_or("").to_string();
                let content_desc = node.attribute("content-desc").unwrap_or("").to_string();
                let resource_id = node.attribute("resource-id").unwrap_or("").to_string();
                let class_name = node.attribute("class").unwrap_or("").to_string();
                let package_name = node.attribute("package").unwrap_or("").to_string();

                if top_package.is_empty() && !package_name.is_empty() {
                    top_package = package_name.clone();
                }

                let clickable = node.attribute("clickable").unwrap_or("false") == "true";
                let enabled = node.attribute("enabled").unwrap_or("true") == "true";
                let focusable = node.attribute("focusable").unwrap_or("false") == "true";
                let focused = node.attribute("focused").unwrap_or("false") == "true";
                let scrollable = node.attribute("scrollable").unwrap_or("false") == "true";
                let selected = node.attribute("selected").unwrap_or("false") == "true";
                let checked = node.attribute("checked").unwrap_or("false") == "true";

                let bounds_str = node.attribute("bounds").unwrap_or("[0,0][0,0]");
                let bounds = Self::parse_bounds(bounds_str);

                if bounds[2] > max_x2 {
                    max_x2 = bounds[2];
                }
                if bounds[3] > max_y2 {
                    max_y2 = bounds[3];
                }

                let width = bounds[2].saturating_sub(bounds[0]);
                let height = bounds[3].saturating_sub(bounds[1]);

                let center_x = bounds[0] + width / 2;
                let center_y = bounds[1] + height / 2;

                let visible = width > 0 && height > 0;
                let role = Self::normalize_role(&class_name, clickable, scrollable);

                // Create stable element ID
                let el_id = if !resource_id.is_empty() {
                    format!("{}_{}", resource_id.split('/').last().unwrap_or(&resource_id), element_idx)
                } else {
                    format!("node_{}", element_idx)
                };

                elements.push(UIElement {
                    id: el_id,
                    text,
                    content_description: content_desc,
                    resource_id,
                    class_name,
                    package_name,
                    clickable,
                    enabled,
                    focusable,
                    focused,
                    scrollable,
                    selected,
                    checked,
                    bounds,
                    center_x,
                    center_y,
                    visible,
                    role,
                });

                element_idx += 1;
            }
        }

        // Determine accurate foreground package: exclude OS system wrappers ("android", "com.android.systemui")
        // and find the most frequent app package among elements.
        let mut package_counts: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
        for el in &elements {
            if !el.package_name.is_empty()
                && el.package_name != "android"
                && el.package_name != "com.android.systemui"
            {
                *package_counts.entry(el.package_name.clone()).or_insert(0) += 1;
            }
        }

        let top_package = package_counts
            .into_iter()
            .max_by_key(|&(_, count)| count)
            .map(|(pkg, _)| pkg)
            .unwrap_or_else(|| {
                // Fallback if all elements belong to system UI or launcher
                elements
                    .iter()
                    .find(|e| !e.package_name.is_empty())
                    .map(|e| e.package_name.clone())
                    .unwrap_or_default()
            });

        let element_count = elements.len();
        let clickable_element_count = elements.iter().filter(|e| e.clickable).count();
        let scrollable_element_count = elements.iter().filter(|e| e.scrollable).count();

        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;

        let xml_size_bytes = xml_str.len();
        let xml_hash = Self::compute_hash(xml_str);

        Ok(ScreenModel {
            device_id: device_id.to_string(),
            package_name: top_package,
            screen_width: max_x2,
            screen_height: max_y2,
            timestamp,
            element_count,
            clickable_element_count,
            scrollable_element_count,
            raw_xml: xml_str.to_string(),
            xml_size_bytes,
            xml_hash,
            elements,
        })
    }

    /// Deterministik hiyerarşik arama ve puanlama algoritması.
    pub async fn find_element(&self, device_id: &str, query: &str) -> Result<Option<ElementMatchResult>, String> {
        let screen = self.inspect_screen(device_id).await?;
        Ok(Self::match_element_in_screen(&screen, query))
    }

    pub fn match_element_in_screen(screen: &ScreenModel, query: &str) -> Option<ElementMatchResult> {
        let q = query.trim();
        if q.is_empty() {
            return None;
        }
        let q_lower = q.to_lowercase();

        let mut best_match: Option<(UIElement, String, u32)> = None;

        for el in &screen.elements {
            if !el.visible {
                continue;
            }

            // 1. Exact text match (Score: 100)
            if el.text == q {
                return Some(ElementMatchResult {
                    element: el.clone(),
                    match_reason: "Tam metin eşleşmesi (Exact text)".to_string(),
                    confidence_score: 100,
                });
            }

            // 2. Exact content description (Score: 95)
            if el.content_description == q {
                return Some(ElementMatchResult {
                    element: el.clone(),
                    match_reason: "Tam açıklama eşleşmesi (Exact content description)".to_string(),
                    confidence_score: 95,
                });
            }

            // 3. Exact resource-id ending segment (Score: 85)
            let res_name = el.resource_id.split('/').last().unwrap_or("");
            if res_name == q {
                let score = 85;
                if best_match.as_ref().map_or(true, |b| b.2 < score) {
                    best_match = Some((el.clone(), "Resource ID tam eşleşmesi".to_string(), score));
                }
            }

            // 4. Case-insensitive exact text / content-desc (Score: 75)
            if el.text.to_lowercase() == q_lower || el.content_description.to_lowercase() == q_lower {
                let score = 75;
                if best_match.as_ref().map_or(true, |b| b.2 < score) {
                    best_match = Some((el.clone(), "Büyük/küçük harf duyarsız tam eşleşme".to_string(), score));
                }
            }

            // 5. Contains match (Score: 60)
            if el.text.to_lowercase().contains(&q_lower) || el.content_description.to_lowercase().contains(&q_lower) {
                let score = 60;
                if best_match.as_ref().map_or(true, |b| b.2 < score) {
                    best_match = Some((el.clone(), "İçeren metin eşleşmesi (Substring match)".to_string(), score));
                }
            }

            // 6. Resource ID contains query (Score: 40)
            if el.resource_id.to_lowercase().contains(&q_lower) {
                let score = 40;
                if best_match.as_ref().map_or(true, |b| b.2 < score) {
                    best_match = Some((el.clone(), "Resource ID parçalı eşleşmesi".to_string(), score));
                }
            }
        }

        best_match.map(|(element, match_reason, confidence_score)| ElementMatchResult {
            element,
            match_reason,
            confidence_score,
        })
    }

    /// İki ekran modeli arasındaki yapısal değişimi karşılaştırır.
    pub async fn check_screen_change(&self, device_id: &str, current: &ScreenModel) -> bool {
        let guard = self.last_screens.lock().await;
        if let Some(prev) = guard.get(device_id) {
            if prev.package_name != current.package_name {
                return true;
            }
            if prev.element_count != current.element_count {
                return true;
            }
            if prev.clickable_element_count != current.clickable_element_count {
                return true;
            }
            // Check first few element texts
            let prev_texts: Vec<&str> = prev.elements.iter().map(|e| e.text.as_str()).take(10).collect();
            let curr_texts: Vec<&str> = current.elements.iter().map(|e| e.text.as_str()).take(10).collect();
            prev_texts != curr_texts
        } else {
            true
        }
    }
}
