use std::path::{Path, PathBuf};
use std::process::{Command, Output};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone)]
pub struct AdbCommandResult {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub success: bool,
}

#[derive(Debug, Clone)]
pub struct AdbClient {
    adb_path: PathBuf,
}

impl AdbClient {
    pub fn new() -> Result<Self, String> {
        let adb_path = Self::find_adb()?;
        Ok(Self { adb_path })
    }

    pub fn find_adb() -> Result<PathBuf, String> {
        // 1. Check if adb is directly executable in PATH
        if let Ok(output) = Self::run_raw_cmd("adb", &["version"]) {
            if output.status.success() {
                return Ok(PathBuf::from("adb"));
            }
        }

        // 2. Check common paths on Windows
        let candidates = [
            PathBuf::from(r"C:\adb\adb.exe"),
            dirs::data_local_dir()
                .map(|p| p.join(r"Android\Sdk\platform-tools\adb.exe"))
                .unwrap_or_default(),
            std::env::var("ANDROID_HOME")
                .map(|p| Path::new(&p).join("platform-tools").join("adb.exe"))
                .unwrap_or_default(),
            std::env::var("ANDROID_SDK_ROOT")
                .map(|p| Path::new(&p).join("platform-tools").join("adb.exe"))
                .unwrap_or_default(),
        ];

        for candidate in &candidates {
            if candidate.exists() && candidate.is_file() {
                return Ok(candidate.clone());
            }
        }

        Err("ADB binary bulunamadı. Lütfen Android SDK Platform Tools kurulumunu ve PATH değişkenini kontrol edin.".to_string())
    }

    fn run_raw_cmd(cmd: &str, args: &[&str]) -> Result<Output, std::io::Error> {
        let mut command = Command::new(cmd);
        command.args(args);

        #[cfg(target_os = "windows")]
        command.creation_flags(CREATE_NO_WINDOW);

        command.output()
    }

    pub fn execute(&self, args: &[&str]) -> Result<String, String> {
        let mut command = Command::new(&self.adb_path);
        command.args(args);

        #[cfg(target_os = "windows")]
        command.creation_flags(CREATE_NO_WINDOW);

        match command.output() {
            Ok(output) => {
                if output.status.success() {
                    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
                } else {
                    let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
                    if err.is_empty() {
                        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
                    } else {
                        Err(err)
                    }
                }
            }
            Err(e) => Err(format!("ADB komutu çalıştırılamadı: {}", e)),
        }
    }

    pub fn execute_detailed_for_device(&self, device_id: &str, args: &[&str]) -> Result<AdbCommandResult, String> {
        let mut full_args = vec!["-s", device_id];
        full_args.extend_from_slice(args);

        let mut command = Command::new(&self.adb_path);
        command.args(&full_args);

        #[cfg(target_os = "windows")]
        command.creation_flags(CREATE_NO_WINDOW);

        match command.output() {
            Ok(output) => {
                let exit_code = output.status.code().unwrap_or(-1);
                let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
                let success = output.status.success();

                Ok(AdbCommandResult {
                    exit_code,
                    stdout,
                    stderr,
                    success,
                })
            }
            Err(e) => Err(format!("ADB komutu çalıştırılamadı: {}", e)),
        }
    }

    pub fn execute_for_device(&self, device_id: &str, args: &[&str]) -> Result<String, String> {
        let mut full_args = vec!["-s", device_id];
        full_args.extend_from_slice(args);
        self.execute(&full_args)
    }

    pub fn execute_raw_bytes(&self, device_id: &str, args: &[&str]) -> Result<Vec<u8>, String> {
        let mut full_args = vec!["-s", device_id];
        full_args.extend_from_slice(args);

        let mut command = Command::new(&self.adb_path);
        command.args(&full_args);

        #[cfg(target_os = "windows")]
        command.creation_flags(CREATE_NO_WINDOW);

        match command.output() {
            Ok(output) => {
                if output.status.success() {
                    Ok(output.stdout)
                } else {
                    let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
                    Err(format!("ADB bayt komutu başarısız: {}", err))
                }
            }
            Err(e) => Err(format!("ADB bayt komutu çalıştırılamadı: {}", e)),
        }
    }

    pub fn get_version(&self) -> Result<String, String> {
        self.execute(&["version"])
    }

    pub fn adb_path_str(&self) -> String {
        self.adb_path.to_string_lossy().to_string()
    }
}
