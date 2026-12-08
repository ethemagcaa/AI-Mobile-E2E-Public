use ai_mobile_test_studio_lib::android::action_engine::ActionEngine;
use ai_mobile_test_studio_lib::android::inspector::ScreenInspector;
use ai_mobile_test_studio_lib::excel::models::{BindingStatus, TestDataBinding};
use ai_mobile_test_studio_lib::excel::resolver::mask_msisdn;

#[test]
fn test_runtime_credential_masking_and_model() {
    let raw_phone = "05550000002";
    let masked = mask_msisdn(raw_phone);
    assert_eq!(masked, "05******02");

    let raw_phone_10 = "5550000002";
    let masked_10 = mask_msisdn(raw_phone_10);
    assert_eq!(masked_10, "55******02");

    let binding = TestDataBinding {
        status: BindingStatus::AutoBound,
        source_sheet: Some("Yüzde".to_string()),
        profile_key: Some("GUEST_USER".to_string()),
        profile: Some("GUEST_USER".to_string()),
        sub_profile: Some("Diğer Operatör".to_string()),
        record_id: Some("REC-001".to_string()),
        masked_msisdn: Some(masked),
        raw_msisdn: Some(raw_phone.to_string()),
        msisdn: Some(raw_phone.to_string()),
        password: Some("SecretPin123".to_string()),
        pin: Some("1234".to_string()),
        otp: None,
        fast_login_code: None,
        binding_mode: Some("AUTO".to_string()),
        binding_method: "EXACT_NORMALIZED_PROFILE".to_string(),
        confidence: 1.0,
        candidates: Vec::new(),
    };

    assert_eq!(binding.status, BindingStatus::AutoBound);
    assert_eq!(binding.masked_msisdn.as_deref(), Some("05******02"));
    assert_eq!(binding.raw_msisdn.as_deref(), Some("05550000002"));
}

#[test]
fn test_semantic_login_resolution() {
    let inspector = ScreenInspector::new();
    let sample_xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.example.app" bounds="[0,0][1080,2400]">
    <node index="1" text="Giriş Yap" resource-id="com.example.app:id/btn_login" class="android.widget.Button" package="com.example.app" bounds="[100,1000][980,1150]" clickable="true" />
    <node index="2" text="Telefon Numaranız" resource-id="com.example.app:id/et_phone" class="android.widget.EditText" package="com.example.app" bounds="[100,700][980,850]" clickable="true" />
    <node index="3" text="Paketler" resource-id="com.example.app:id/tab_packages" class="android.widget.TextView" package="com.example.app" content-desc="Paketler Sekmesi" bounds="[270,2200][540,2380]" clickable="true" />
    <node index="4" text="Hesabım" resource-id="com.example.app:id/tab_account" class="android.widget.TextView" package="com.example.app" content-desc="Hesabım Sekmesi" bounds="[540,2200][810,2380]" clickable="true" />
  </node>
</hierarchy>"#;

    let screen = inspector.parse_xml_hierarchy("test_device", sample_xml).unwrap();

    // 1. "Giriş yap butonuna bas" -> resolves to Giriş Yap button
    let res1 = ActionEngine::resolve_target(&screen, "Giriş yap butonuna bas").unwrap();
    assert_eq!(res1.element.text, "Giriş Yap");
    assert!(res1.confidence_score >= 90);

    // 2. "Paketler tabı tıklanır." -> resolves to Paketler
    let res2 = ActionEngine::resolve_target(&screen, "Paketler tabı tıklanır.").unwrap();
    assert_eq!(res2.element.text, "Paketler");
    assert!(res2.confidence_score >= 90);

    // 3. "Hesabım seçilir." -> resolves to Hesabım
    let res3 = ActionEngine::resolve_target(&screen, "Hesabım seçilir.").unwrap();
    assert_eq!(res3.element.text, "Hesabım");
    assert!(res3.confidence_score >= 90);
}

#[test]
fn test_msisdn_input_resolution() {
    let inspector = ScreenInspector::new();
    let sample_xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.example.app" bounds="[0,0][1080,2400]">
    <node index="1" text="Cep Telefonu Numaranız" resource-id="com.example.app:id/et_phone_number" class="android.widget.EditText" package="com.example.app" bounds="[100,500][980,650]" clickable="true" focusable="true" />
    <node index="2" text="Devam Et" resource-id="com.example.app:id/btn_continue" class="android.widget.Button" package="com.example.app" bounds="[100,800][980,950]" clickable="true" />
  </node>
</hierarchy>"#;

    let screen = inspector.parse_xml_hierarchy("test_device", sample_xml).unwrap();

    let res = ActionEngine::resolve_target(&screen, "Cep Telefonu Numaranız").unwrap();
    assert_eq!(res.element.class_name, "android.widget.EditText");
    assert_eq!(res.element.text, "Cep Telefonu Numaranız");
}

#[test]
fn test_false_pass_prevention_on_unresolved_target() {
    let inspector = ScreenInspector::new();
    let sample_xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.example.app" bounds="[0,0][1080,2400]">
    <node index="1" text="Ana Sayfa" class="android.widget.TextView" package="com.example.app" bounds="[100,100][300,200]" />
  </node>
</hierarchy>"#;

    let screen = inspector.parse_xml_hierarchy("test_device", sample_xml).unwrap();

    // Query for non-existent button must strictly return TARGET_NOT_FOUND error
    let err = ActionEngine::resolve_target(&screen, "Tarifeler ve Ek Paketler").unwrap_err();
    assert_eq!(err.0, "TARGET_NOT_FOUND");
}

#[test]
fn test_clean_target_query_variations() {
    assert_eq!(ActionEngine::clean_target_query("Paketler tabı tıklanır."), "Paketler");
    assert_eq!(ActionEngine::clean_target_query("Giriş yap butonuna bas"), "Giriş yap");
    assert_eq!(ActionEngine::clean_target_query("Hesabım butonu seçilir"), "Hesabım");
    assert_eq!(ActionEngine::clean_target_query("'Play Store' uygulamasını aç"), "Play Store");
}
