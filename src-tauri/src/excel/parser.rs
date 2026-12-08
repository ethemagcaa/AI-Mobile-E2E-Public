use calamine::{open_workbook_auto_from_rs, Data, Reader};
use std::collections::HashMap;
use std::io::Cursor;
use std::path::Path;

use super::models::*;
use super::resolver::{mask_msisdn, normalize_token, TestDataResolver};

pub const MAX_WORKBOOK_BYTES: usize = 25 * 1024 * 1024; // 25 MB
pub const MAX_WORKBOOK_SHEETS: usize = 50;
pub const MAX_ROWS_PER_SHEET: usize = 50_000;
pub const MAX_COLS_PER_SHEET: usize = 200;
pub const MAX_TOTAL_CELLS: usize = 500_000;

pub struct ExcelParser;

pub fn normalize_key(s: &str) -> String {
    normalize_token(s)
}

impl ExcelParser {
    /// Satırdaki test başlık anahtar kelimelerini puanlar
    fn score_header_row(row: &[String]) -> usize {
        let keywords = [
            "senaryo", "adim", "islem", "action", "beklenen", "expected", "sonuc", "result",
            "no", "id", "baslik", "title", "alan", "modul", "on kosul", "precondition",
            "oncelik", "priority", "etiket", "tag", "msisdn", "telefon", "sifre", "password",
            "key", "kullanici", "user", "hesap", "account", "tip", "type", "description",
            "aciklama", "step", "sira", "durum", "status", "test no", "tc id",
            "deeplink", "applink", "link", "notlar", "target data", "giris yapilacak data"
        ];

        let mut score = 0;
        let mut non_empty = 0;

        for cell in row {
            let norm = normalize_key(cell);
            if !norm.is_empty() {
                non_empty += 1;
                for kw in &keywords {
                    if norm.contains(kw) {
                        score += 15;
                        break;
                    }
                }
            }
        }

        score + non_empty
    }

    /// Excel dosyasını yerel baytlar üzerinden (Local in-memory) okur ve ham sayfaları döner.
    /// Güvenilmeyen veya aşırı büyük Excel dosyalarına karşı boyut, sayfa, satır, sütun ve hücre sınırları uygular.
    pub fn parse_workbook_bytes(file_name: &str, bytes: &[u8]) -> Result<WorkbookMetadata, String> {
        if bytes.is_empty() {
            return Err("Excel dosyası boş (0 bayt).".to_string());
        }
        if bytes.len() > MAX_WORKBOOK_BYTES {
            return Err(format!(
                "Excel dosya boyutu güvenlik sınırını aşıyor ({} bayt > {} MB).",
                bytes.len(),
                MAX_WORKBOOK_BYTES / (1024 * 1024)
            ));
        }

        let cursor = Cursor::new(bytes);
        let mut workbook = open_workbook_auto_from_rs(cursor)
            .map_err(|e| format!("Excel dosyası açılamadı (Geçersiz veya bozuk XLSX): {}", e))?;

        let sheet_names = workbook.sheet_names();
        if sheet_names.is_empty() {
            return Err("Excel dosyası boş (Hiçbir çalışma sayfası bulunamadı).".to_string());
        }
        if sheet_names.len() > MAX_WORKBOOK_SHEETS {
            return Err(format!(
                "Excel sayfa sayısı güvenlik sınırını aşıyor ({} > {}).",
                sheet_names.len(),
                MAX_WORKBOOK_SHEETS
            ));
        }

        let mut raw_sheets = Vec::new();
        let mut total_cells_seen: usize = 0;

        for sheet_name in sheet_names {
            if let Ok(range) = workbook.worksheet_range(&sheet_name) {
                let total_rows = range.height();
                let total_columns = range.width();

                if total_rows > MAX_ROWS_PER_SHEET {
                    return Err(format!(
                        "Excel güvenlik sınırı aşıldı: '{}' sayfası {} satır limitini aşıyor ({}).",
                        sheet_name, MAX_ROWS_PER_SHEET, total_rows
                    ));
                }
                if total_columns > MAX_COLS_PER_SHEET {
                    return Err(format!(
                        "Excel güvenlik sınırı aşıldı: '{}' sayfası {} sütun limitini aşıyor ({}).",
                        sheet_name, MAX_COLS_PER_SHEET, total_columns
                    ));
                }

                let sheet_cells = total_rows.saturating_mul(total_columns);
                total_cells_seen = total_cells_seen.saturating_add(sheet_cells);
                if total_cells_seen > MAX_TOTAL_CELLS {
                    return Err(format!(
                        "Excel güvenlik sınırı aşıldı: Toplam hücre sayısı {} limitini aşıyor.",
                        MAX_TOTAL_CELLS
                    ));
                }

                let mut raw_rows: Vec<Vec<String>> = Vec::new();

                for r in range.rows() {
                    let row_strs: Vec<String> = r
                        .iter()
                        .map(|cell| match cell {
                            Data::Empty => "".to_string(),
                            Data::String(s) => s.trim().to_string(),
                            Data::Float(f) => {
                                if f.fract() == 0.0 {
                                    format!("{}", *f as i64)
                                } else {
                                    format!("{}", f)
                                }
                            }
                            Data::Int(i) => format!("{}", i),
                            Data::Bool(b) => format!("{}", b),
                            Data::DateTime(d) => format!("{}", d),
                            Data::DateTimeIso(d) => d.clone(),
                            Data::DurationIso(d) => d.clone(),
                            Data::Error(e) => format!("ERR:{:?}", e),
                        })
                        .collect();

                    // Sadece tamamen boş olmayan satırları tut
                    if row_strs.iter().any(|s| !s.is_empty()) {
                        raw_rows.push(row_strs);
                    }
                }

                if raw_rows.is_empty() {
                    raw_sheets.push(RawSheet {
                        name: sheet_name.clone(),
                        total_rows: 0,
                        total_columns,
                        detected_header_row: 0,
                        headers: Vec::new(),
                        preview_rows: Vec::new(),
                        all_rows: Vec::new(),
                    });
                    continue;
                }

                // Başlık Satırını Otomatik Tespit Et (İlk 20 satırı incele)
                let max_scan = raw_rows.len().min(20);
                let mut best_header_idx = 0;
                let mut highest_score = 0;

                for (idx, row) in raw_rows.iter().take(max_scan).enumerate() {
                    let score = Self::score_header_row(row);
                    if score > highest_score {
                        highest_score = score;
                        best_header_idx = idx;
                    }
                }

                let headers = raw_rows[best_header_idx].clone();
                let all_rows = raw_rows[best_header_idx..].to_vec();
                let preview_rows = all_rows.iter().skip(1).take(5).cloned().collect();

                println!(
                    "[EXCEL] SHEET='{}' ROWS={} DETECTED_HEADER_ROW={} HEADERS={:?}",
                    sheet_name, total_rows, best_header_idx, headers
                );

                raw_sheets.push(RawSheet {
                    name: sheet_name.clone(),
                    total_rows,
                    total_columns,
                    detected_header_row: best_header_idx,
                    headers,
                    preview_rows,
                    all_rows,
                });
            }
        }

        Ok(WorkbookMetadata {
            file_name: file_name.to_string(),
            file_size_bytes: bytes.len(),
            file_path: None,
            sheets: raw_sheets,
        })
    }

    /// Excel dosyasını yerel disk yolundan okur (dosya boyutu üst sınırı önceden kontrol edilir).
    pub fn parse_workbook_file(file_path: &str) -> Result<WorkbookMetadata, String> {
        let path = Path::new(file_path);
        let file_meta = std::fs::metadata(path)
            .map_err(|e| format!("Dosya bilgisi okunamadı ({}): {}", file_path, e))?;
        if file_meta.len() as usize > MAX_WORKBOOK_BYTES {
            return Err(format!(
                "Excel dosya boyutu güvenlik sınırını aşıyor ({} bayt > {} MB).",
                file_meta.len(),
                MAX_WORKBOOK_BYTES / (1024 * 1024)
            ));
        }

        let bytes = std::fs::read(path)
            .map_err(|e| format!("Dosya okunamadı ({}): {}", file_path, e))?;

        let file_name = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "workbook.xlsx".to_string());

        let mut meta = Self::parse_workbook_bytes(&file_name, &bytes)?;
        meta.file_path = Some(file_path.to_string());
        Ok(meta)
    }

    /// Ham Excel verilerini kullanıcı sütun eşleştirmesi ve sayfa sınıflandırmasına göre normalize eder.
    pub fn normalize_workbook(request: NormalizeWorkbookRequest) -> Result<NormalizedTestPlan, String> {
        let mut test_data_records = Vec::new();
        let mut test_suites = Vec::new();
        let mut warnings = Vec::new();
        let mut errors = Vec::new();
        let mut ignored_rows_count = 0;
        let mut total_cases_count = 0;
        let mut total_steps_count = 0;

        println!(
            "[EXCEL] NORMALIZE_START FILE='{}' TOTAL_SHEETS={}",
            request.file_name,
            request.sheets.len()
        );

        let raw_sheet_map: HashMap<String, &RawSheet> = request
            .raw_sheets
            .iter()
            .map(|s| (s.name.clone(), s))
            .collect();

        // 1. ADIM: Önce tüm TEST_DATA sayfalarını ayrıştır (Böylece tüm suite'ler için veri hazır olur)
        for sheet_cfg in &request.sheets {
            if sheet_cfg.classification != SheetType::TestData {
                continue;
            }

            let sheet_name = &sheet_cfg.sheet_name;
            let raw_sheet = match raw_sheet_map.get(sheet_name) {
                Some(s) => *s,
                None => {
                    let w = format!("'{}' sayfası ham çalışma kitabında bulunamadı.", sheet_name);
                    println!("[EXCEL] NORMALIZE_WARNING SHEET='{}' REASON='{}'", sheet_name, w);
                    warnings.push(w);
                    continue;
                }
            };

            println!(
                "[EXCEL] NORMALIZE_SHEET NAME='{}' ROLE=TEST_DATA HEADER_ROW={:?} MAPPINGS={:?}",
                sheet_name, sheet_cfg.header_row_index, sheet_cfg.column_mapping
            );

            if raw_sheet.all_rows.len() <= 1 {
                let w = format!("Test Verisi sayfası '{}' boş veya sadece başlık içeriyor.", sheet_name);
                println!("[EXCEL] NORMALIZE_WARNING SHEET='{}' REASON='{}'", sheet_name, w);
                warnings.push(w);
                continue;
            }

            let headers = &raw_sheet.headers;
            let mut header_index_map: HashMap<String, usize> = HashMap::new();
            for (idx, name) in headers.iter().enumerate() {
                header_index_map.insert(name.clone(), idx);
                header_index_map.insert(normalize_key(name), idx);
            }

            for (row_idx, row) in raw_sheet.all_rows.iter().skip(1).enumerate() {
                let mut fields = HashMap::new();
                let mut key = String::new();
                let mut profile: Option<String> = None;
                let mut sub_profile: Option<String> = None;
                let mut raw_msisdn: Option<String> = None;

                // 1. Eşleştirilmiş sütunlardan oku
                for (concept, mapped_col_name) in &sheet_cfg.column_mapping {
                    let norm_mapped = normalize_key(mapped_col_name);
                    let col_idx = header_index_map
                        .get(mapped_col_name)
                        .or_else(|| header_index_map.get(&norm_mapped))
                        .copied();

                    if let Some(c_idx) = col_idx {
                        if c_idx < row.len() {
                            let val = row[c_idx].trim().to_string();
                            if !val.is_empty() {
                                if concept == "DATA_KEY" || concept == "KEY" || concept == "TYPE" || concept == "PROFILE" {
                                    key = val.clone();
                                    profile = Some(val.clone());
                                } else if concept == "SUB_PROFILE" || concept == "OPERATOR" || concept == "DESCRIPTION" {
                                    sub_profile = Some(val.clone());
                                } else if concept == "MSISDN" || concept == "TELEFON" || concept == "PHONE" {
                                    raw_msisdn = Some(val.clone());
                                }
                                fields.insert(concept.to_lowercase(), val);
                            }
                        }
                    }
                }

                // 2. Otomatik hücre içeriği tespiti (Telefon, Şifre vb.)
                for (cell_idx, cell) in row.iter().enumerate() {
                    let clean_digits: String = cell.chars().filter(|c| c.is_digit(10)).collect();
                    if (clean_digits.starts_with("05") && clean_digits.len() == 11)
                        || (clean_digits.starts_with("5") && clean_digits.len() == 10)
                    {
                        if raw_msisdn.is_none() {
                            raw_msisdn = Some(cell.trim().to_string());
                        }
                        if !fields.contains_key("msisdn") {
                            fields.insert("msisdn".to_string(), cell.trim().to_string());
                        }
                    } else if sub_profile.is_none() && cell_idx == 1 && !cell.trim().is_empty() && clean_digits.len() < 7 {
                        // Eğer 2. sütun telefon değilse alt profil (örn: "Diğer Operatör") olabilir
                        sub_profile = Some(cell.trim().to_string());
                    }
                }

                // Eğer özel bir anahtar sütunu seçilmediyse ilk sütunu kullan
                if key.is_empty() {
                    key = row.first().cloned().unwrap_or_else(|| format!("DATA_{}", row_idx + 1));
                    profile = Some(key.clone());
                }

                let masked_msisdn = raw_msisdn.as_deref().map(mask_msisdn);

                if !fields.is_empty() || !key.is_empty() {
                    test_data_records.push(TestDataRecord {
                        id: format!("TD-{:03}", test_data_records.len() + 1),
                        key,
                        source_sheet: Some(sheet_name.clone()),
                        profile,
                        sub_profile,
                        msisdn: raw_msisdn,
                        masked_msisdn,
                        fields,
                    });
                }
            }
        }

        // 2. ADIM: TEST_CASES sayfalarını ayrıştır ve TestDataResolver ile otomatik eşleştir
        for sheet_cfg in &request.sheets {
            let sheet_name = &sheet_cfg.sheet_name;
            let raw_sheet = match raw_sheet_map.get(sheet_name) {
                Some(s) => *s,
                None => continue,
            };

            match sheet_cfg.classification {
                SheetType::Ignore | SheetType::Unknown => {
                    ignored_rows_count += raw_sheet.all_rows.len();
                }
                SheetType::TestData => {
                    // 1. Adımda zaten işlendi
                }
                SheetType::TestCases => {
                    println!(
                        "[EXCEL] NORMALIZE_SHEET NAME='{}' ROLE=TEST_CASES HEADER_ROW={:?} MAPPINGS={:?}",
                        sheet_name, sheet_cfg.header_row_index, sheet_cfg.column_mapping
                    );

                    if raw_sheet.all_rows.len() <= 1 {
                        let w = format!("Test Senaryoları sayfası '{}' boş veya veri içermiyor.", sheet_name);
                        println!("[EXCEL] NORMALIZE_WARNING SHEET='{}' REASON='{}'", sheet_name, w);
                        warnings.push(w);
                        continue;
                    }

                    let headers = &raw_sheet.headers;
                    let mut header_index_map: HashMap<String, usize> = HashMap::new();
                    for (idx, name) in headers.iter().enumerate() {
                        header_index_map.insert(name.clone(), idx);
                        header_index_map.insert(normalize_key(name), idx);
                    }

                    // ACTION_TEXT arama
                    let action_col_name = sheet_cfg.column_mapping.get("ACTION_TEXT").cloned();
                    let mut action_col_idx = action_col_name.as_ref().and_then(|name| {
                        header_index_map.get(name).or_else(|| header_index_map.get(&normalize_key(name))).copied()
                    });

                    // Otomatik Fallback: Başlıklardan senaryo / işlem içeren ilk sütunu bul
                    if action_col_idx.is_none() {
                        for (idx, h) in headers.iter().enumerate() {
                            let norm = normalize_key(h);
                            if norm.contains("senaryo") || norm.contains("islem") || norm.contains("adim") || norm.contains("action") || norm.contains("tanim") {
                                action_col_idx = Some(idx);
                                break;
                            }
                        }
                    }

                    // Hala bulunamadıysa en uzun metne sahip sütunu seç (QA senaryo metni)
                    if action_col_idx.is_none() && !headers.is_empty() {
                        let mut max_avg_len = 0;
                        let mut best_idx = 0;
                        for col_i in 0..headers.len() {
                            let total_len: usize = raw_sheet.all_rows.iter().skip(1).take(10).map(|r| r.get(col_i).map(|s| s.len()).unwrap_or(0)).sum();
                            if total_len > max_avg_len {
                                max_avg_len = total_len;
                                best_idx = col_i;
                            }
                        }
                        action_col_idx = Some(best_idx);
                    }

                    if action_col_idx.is_none() {
                        let warn_msg = format!("'{}' sayfasında işlem metni sütunu bulunamadı, bu sayfa yoksayılıyor.", sheet_name);
                        println!("[EXCEL] NORMALIZE_WARNING SHEET='{}' REASON='{}'", sheet_name, warn_msg);
                        warnings.push(warn_msg);
                        continue;
                    }

                    let action_idx = action_col_idx.unwrap();
                    let case_id_idx = sheet_cfg.column_mapping.get("CASE_ID").and_then(|n| {
                        header_index_map.get(n).or_else(|| header_index_map.get(&normalize_key(n))).copied()
                    });
                    let case_name_idx = sheet_cfg.column_mapping.get("CASE_NAME").and_then(|n| {
                        header_index_map.get(n).or_else(|| header_index_map.get(&normalize_key(n))).copied()
                    });
                    let step_no_idx = sheet_cfg.column_mapping.get("STEP_NO").and_then(|n| {
                        header_index_map.get(n).or_else(|| header_index_map.get(&normalize_key(n))).copied()
                    });
                    let expected_idx = sheet_cfg.column_mapping.get("EXPECTED_RESULT").and_then(|n| {
                        header_index_map.get(n).or_else(|| header_index_map.get(&normalize_key(n))).copied()
                    });
                    let precondition_idx = sheet_cfg.column_mapping.get("PRECONDITION").and_then(|n| {
                        header_index_map.get(n).or_else(|| header_index_map.get(&normalize_key(n))).copied()
                    });
                    let desc_idx = sheet_cfg.column_mapping.get("DESCRIPTION").and_then(|n| {
                        header_index_map.get(n).or_else(|| header_index_map.get(&normalize_key(n))).copied()
                    });
                    let priority_idx = sheet_cfg.column_mapping.get("PRIORITY").and_then(|n| {
                        header_index_map.get(n).or_else(|| header_index_map.get(&normalize_key(n))).copied()
                    });
                    let tag_idx = sheet_cfg.column_mapping.get("TAG").and_then(|n| {
                        header_index_map.get(n).or_else(|| header_index_map.get(&normalize_key(n))).copied()
                    });
                    let mut target_data_idx = sheet_cfg.column_mapping.get("TARGET_DATA").and_then(|n| {
                        header_index_map.get(n).or_else(|| header_index_map.get(&normalize_key(n))).copied()
                    });

                    if target_data_idx.is_none() {
                        for (idx, h) in headers.iter().enumerate() {
                            let norm = normalize_key(h);
                            if norm.contains("targetdata")
                                || norm.contains("target data")
                                || norm.contains("test data")
                                || norm.contains("testdata")
                                || norm.contains("test verisi")
                                || norm.contains("msisdn")
                                || norm.contains("gsm")
                                || norm.contains("telefon")
                                || norm.contains("numara")
                                || norm == "veri"
                                || norm == "data"
                                || norm == "deger"
                            {
                                target_data_idx = Some(idx);
                                break;
                            }
                        }
                    }

                    let mut current_case: Option<TestCase> = None;
                    let mut suite_cases = Vec::new();
                    let mut case_counter = 1;

                    for (_row_idx, row) in raw_sheet.all_rows.iter().skip(1).enumerate() {
                        let raw_action = if action_idx < row.len() {
                            row[action_idx].trim().to_string()
                        } else {
                            "".to_string()
                        };

                        let expected_result = expected_idx.and_then(|idx| row.get(idx)).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());

                        // Adım metni boşsa fakat beklenen sonuç varsa (doğrulama adımı), beklenen sonucu işlem metni olarak kullan
                        let action_text = if !raw_action.is_empty() {
                            raw_action
                        } else if let Some(ref exp) = expected_result {
                            exp.clone()
                        } else {
                            "".to_string()
                        };

                        if action_text.is_empty() {
                            ignored_rows_count += 1;
                            continue;
                        }

                        let actual_excel_row = raw_sheet.detected_header_row + _row_idx + 2;
                        let mut raw_target_data = target_data_idx
                            .and_then(|idx| row.get(idx))
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty() && s != "—" && s != "-");

                        // Unconventional column fallback: if target_data_idx is empty/unmapped, check other cells in the row for a 10-11 digit Turkish GSM number
                        if raw_target_data.is_none() {
                            for (c_idx, cell_val) in row.iter().enumerate() {
                                if Some(c_idx) == case_id_idx || c_idx == action_idx || Some(c_idx) == expected_idx {
                                    continue;
                                }
                                let trimmed = cell_val.trim();
                                let clean_digits: String = trimmed.chars().filter(|c| c.is_ascii_digit()).collect();
                                if (clean_digits.starts_with("5") && clean_digits.len() == 10)
                                    || (clean_digits.starts_with("05") && clean_digits.len() == 11)
                                    || (clean_digits.starts_with("905") && clean_digits.len() == 12)
                                {
                                    raw_target_data = Some(trimmed.to_string());
                                    break;
                                }
                            }
                        }

                        let log_target_data = raw_target_data.clone().unwrap_or_default();
                        println!("[IMPORT] satır {} TargetData=\"{}\"", actual_excel_row, log_target_data);

                        let raw_case_id = case_id_idx.and_then(|idx| row.get(idx)).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
                        let raw_case_name = case_name_idx.and_then(|idx| row.get(idx)).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
                        let raw_precondition = precondition_idx.and_then(|idx| row.get(idx)).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
                        let raw_desc = desc_idx.and_then(|idx| row.get(idx)).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
                        let raw_priority = priority_idx.and_then(|idx| row.get(idx)).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
                        let raw_tag = tag_idx.and_then(|idx| row.get(idx)).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());

                        let step_order = step_no_idx
                            .and_then(|idx| row.get(idx))
                            .and_then(|s| s.parse::<u32>().ok())
                            .unwrap_or_else(|| {
                                current_case.as_ref().map_or(1, |c| c.steps.len() as u32 + 1)
                            });

                        // Yeni bir TestCase başlangıcı mı? (Case ID veya Case Name doluysa)
                        let is_new_case = raw_case_id.is_some() || (raw_case_name.is_some() && current_case.as_ref().map_or(true, |c| c.name != raw_case_name.clone().unwrap()));

                        if is_new_case || current_case.is_none() {
                            if let Some(finished_case) = current_case.take() {
                                total_cases_count += 1;
                                total_steps_count += finished_case.steps.len();
                                suite_cases.push(finished_case);
                            }

                            let case_id = raw_case_id.unwrap_or_else(|| format!("TC-{:03}", case_counter));
                            let case_name = raw_case_name.unwrap_or_else(|| format!("Senaryo {}", case_id));
                            case_counter += 1;

                            current_case = Some(TestCase {
                                id: case_id,
                                name: case_name,
                                precondition: raw_precondition,
                                description: raw_desc,
                                priority: raw_priority,
                                tag: raw_tag,
                                target_data: raw_target_data.clone(),
                                source_sheet: Some(sheet_name.clone()),
                                excel_row_number: Some(actual_excel_row),
                                steps: Vec::new(),
                            });
                        }

                        // Adımı mevcut senaryoya ekle (Orijinal metni birebir koruyarak)
                        if let Some(ref mut c) = current_case {
                            if c.target_data.is_none() && raw_target_data.is_some() {
                                c.target_data = raw_target_data.clone();
                            }
                            c.steps.push(TestStep {
                                order: step_order,
                                original_action_text: action_text,
                                original_expected_result: expected_result,
                                target_data: raw_target_data,
                                excel_row_number: Some(actual_excel_row),
                            });
                        }
                    }

                    if let Some(finished_case) = current_case {
                        total_cases_count += 1;
                        total_steps_count += finished_case.steps.len();
                        suite_cases.push(finished_case);
                    }

                    // Otomatik TestData Binding Çözümlemesi
                    let data_binding = TestDataResolver::resolve_binding_for_suite(
                        sheet_name,
                        sheet_name,
                        sheet_cfg.test_data_binding.as_deref(),
                        &test_data_records,
                    );

                    let masked_log = data_binding.masked_msisdn.as_deref().unwrap_or("[NONE]");
                    let source_log = data_binding.source_sheet.as_deref().unwrap_or("[NONE]");
                    println!(
                        "[EXCEL] DATA_BINDING SUITE='{}' STATUS={:?} METHOD='{}' PROFILE='{}' MASKED_MSISDN='{}' SOURCE_SHEET='{}'",
                        sheet_name,
                        data_binding.status,
                        data_binding.binding_method,
                        data_binding.profile.as_deref().unwrap_or("[NONE]"),
                        masked_log,
                        source_log
                    );

                    let legacy_binding_key = data_binding.profile.clone().or_else(|| data_binding.record_id.clone());

                    test_suites.push(TestSuite {
                        id: format!("SUITE-{:02}", test_suites.len() + 1),
                        name: sheet_name.clone(),
                        source_sheet: sheet_name.clone(),
                        test_data_binding: legacy_binding_key,
                        data_binding: Some(data_binding),
                        cases: suite_cases,
                    });
                }
            }
        }

        if test_suites.is_empty() && test_data_records.is_empty() {
            let err = "Çalışma kitabında geçerli hiçbir test senaryosu veya test verisi bulunamadı.".to_string();
            eprintln!("[EXCEL] NORMALIZE_ERROR REASON='{}'", err);
            errors.push(err);
        }

        println!(
            "[EXCEL] NORMALIZE_SUCCESS SUITES={} CASES={} STEPS={} TEST_DATA={} WARNINGS={}",
            test_suites.len(),
            total_cases_count,
            total_steps_count,
            test_data_records.len(),
            warnings.len()
        );

        let report = ImportValidationReport {
            total_imported_cases: total_cases_count,
            total_imported_steps: total_steps_count,
            total_test_data_records: test_data_records.len(),
            warnings,
            errors,
            ignored_rows_count,
        };

        Ok(NormalizedTestPlan {
            file_name: request.file_name,
            test_data: test_data_records,
            suites: test_suites,
            auth_config: None,
            validation: report,
        })
    }
}
