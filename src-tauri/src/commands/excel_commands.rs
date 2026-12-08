use crate::excel::{ExcelParser, NormalizeWorkbookRequest, NormalizedTestPlan, WorkbookMetadata};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use std::path::Path;

#[tauri::command]
pub fn parse_excel_file(file_path: String) -> Result<WorkbookMetadata, String> {
    let p = Path::new(&file_path);
    if p.exists() {
        return ExcelParser::parse_workbook_file(&file_path);
    }

    // Proje kök dizini ve göreceli yolları dene
    let mut candidates = vec![
        format!("../{}", file_path),
        format!("./{}", file_path),
    ];
    if let Ok(user_profile) = std::env::var("USERPROFILE") {
        candidates.push(format!("{}/Desktop/{}", user_profile.replace('\\', "/"), file_path));
    }

    for c in &candidates {
        if Path::new(c).exists() {
            return ExcelParser::parse_workbook_file(c);
        }
    }

    ExcelParser::parse_workbook_file(&file_path)
}

#[tauri::command]
pub fn parse_excel_bytes(
    file_name: String,
    base64_data: Option<String>,
    bytes: Option<Vec<u8>>,
) -> Result<WorkbookMetadata, String> {
    let raw_bytes = if let Some(b64) = base64_data {
        BASE64
            .decode(&b64)
            .map_err(|e| format!("Base64 çözme hatası: {}", e))?
    } else if let Some(b) = bytes {
        b
    } else {
        return Err("Excel bayt verisi veya base64 dizgisi sağlanmadı.".to_string());
    };

    let mut meta = ExcelParser::parse_workbook_bytes(&file_name, &raw_bytes)?;

    // Disk üzerindeki orijinal dosya yolunu bağla (Phase G Hotfix)
    if meta.file_path.is_none() {
        let mut candidates = vec![
            format!("./sample_workbooks/{}", file_name),
            format!("../sample_workbooks/{}", file_name),
            format!("./{}", file_name),
            format!("../{}", file_name),
        ];
        if let Ok(user_profile) = std::env::var("USERPROFILE") {
            candidates.insert(0, format!("{}/Desktop/{}", user_profile.replace('\\', "/"), file_name));
        }
        for c in &candidates {
            if Path::new(c).exists() {
                meta.file_path = Some(c.to_string());
                break;
            }
        }

        // Eğer disk üzerinde bulunamazsa, raw_bytes'ı yerel önbellek dizinine kaydet
        if meta.file_path.is_none() {
            let cache_dir = Path::new("test_runs/cached_workbooks");
            if std::fs::create_dir_all(cache_dir).is_ok() {
                let cache_file = cache_dir.join(&file_name);
                if std::fs::write(&cache_file, &raw_bytes).is_ok() {
                    if let Ok(canon) = cache_file.canonicalize() {
                        meta.file_path = Some(canon.to_string_lossy().to_string());
                    } else {
                        meta.file_path = Some(cache_file.to_string_lossy().to_string());
                    }
                }
            }
        }
    }

    Ok(meta)
}

#[tauri::command]
pub fn normalize_excel_workbook(request: NormalizeWorkbookRequest) -> Result<NormalizedTestPlan, String> {
    ExcelParser::normalize_workbook(request)
}

#[tauri::command]
pub async fn pick_excel_file() -> Result<Option<String>, String> {
    #[cfg(target_os = "windows")]
    {
        tokio::task::spawn_blocking(|| {
            let ps_script = r#"
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Filter = 'Excel Dosyaları (*.xlsx;*.xls)|*.xlsx;*.xls|Tüm Dosyalar (*.*)|*.*'
$dialog.Title = 'Excel Test Dosyası Seçin'
$dialog.RestoreDirectory = $true
if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    Write-Output $dialog.FileName
}
"#;
            let output = std::process::Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-Command", ps_script])
                .output();

            match output {
                Ok(out) => {
                    let path_str = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    if path_str.is_empty() {
                        Ok(None)
                    } else {
                        Ok(Some(path_str))
                    }
                }
                Err(e) => Err(format!("Dosya seçim penceresi açılamadı: {}", e)),
            }
        })
        .await
        .map_err(|e| format!("Dosya seçici görev hatası: {}", e))?
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(None)
    }
}
