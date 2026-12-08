use ai_mobile_test_studio_lib::android::{
    ActionEngine, ActionType, ScreenInspector,
};

#[test]
fn test_login_cta_discovery_and_normalization() {
    let raw_cta = "Giriş Yap butonuna tıkla";
    let cleaned = ActionEngine::clean_target_query(raw_cta);
    assert_eq!(cleaned, "Giriş Yap");

    let raw_cta2 = "Hızlı Giriş butonuna basılır.";
    let cleaned2 = ActionEngine::clean_target_query(raw_cta2);
    assert_eq!(cleaned2, "Hızlı Giriş");
}

#[test]
fn test_msisdn_field_discovery_and_resolution() {
    let inspector = ScreenInspector::new();
    let sample_xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
    <hierarchy rotation="0">
        <node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.example.app" bounds="[0,0][1080,2400]">
            <node index="0" text="" resource-id="com.example.app:id/et_phone_number" class="android.widget.EditText" package="com.example.app" bounds="[100,500][980,620]" clickable="true" />
            <node index="1" text="Devam Et" resource-id="com.example.app:id/btn_continue" class="android.widget.Button" package="com.example.app" bounds="[100,700][980,820]" clickable="true" />
        </node>
    </hierarchy>"#;

    let screen = inspector.parse_xml_hierarchy("test_device", sample_xml).unwrap();

    // 1. Resolve phone input field
    let res = ActionEngine::resolve_target(&screen, "phone_number").unwrap();
    assert_eq!(res.element.class_name, "android.widget.EditText");
    assert_eq!(res.element.resource_id, "com.example.app:id/et_phone_number");

    // 2. Resolve Devam submit button
    let res_btn = ActionEngine::resolve_target(&screen, "Devam Et").unwrap();
    assert_eq!(res_btn.element.class_name, "android.widget.Button");
    assert_eq!(res_btn.element.text, "Devam Et");
}

#[test]
fn test_authenticated_state_vs_login_screen_detection() {
    let inspector = ScreenInspector::new();

    // 1. Authenticated Dashboard Screen
    let auth_xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
    <hierarchy rotation="0">
        <node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.example.app" bounds="[0,0][1080,2400]">
            <node index="0" text="Paketler" resource-id="com.example.app:id/tab_packages" class="android.widget.TextView" bounds="[100,2200][300,2350]" clickable="true" />
            <node index="1" text="Hesabım" resource-id="com.example.app:id/tab_account" class="android.widget.TextView" bounds="[400,2200][600,2350]" clickable="true" />
            <node index="2" text="Kalan Kullanım" resource-id="com.example.app:id/tv_usage" class="android.widget.TextView" bounds="[100,300][980,500]" />
        </node>
    </hierarchy>"#;

    let auth_screen = inspector.parse_xml_hierarchy("test_device", auth_xml).unwrap();
    let all_texts = auth_screen.elements.iter().map(|e| e.text.clone()).collect::<Vec<_>>().join(" ");
    assert!(all_texts.contains("Paketler"));
    assert!(all_texts.contains("Hesabım"));
    assert!(all_texts.contains("Kalan Kullanım"));

    // 2. Login Required Screen
    let login_xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
    <hierarchy rotation="0">
        <node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.example.app" bounds="[0,0][1080,2400]">
            <node index="0" text="Giriş Yap" resource-id="com.example.app:id/btn_login" class="android.widget.Button" bounds="[100,500][980,650]" clickable="true" />
            <node index="1" text="Hızlı Giriş" resource-id="com.example.app:id/btn_fast_login" class="android.widget.Button" bounds="[100,700][980,850]" clickable="true" />
        </node>
    </hierarchy>"#;

    let login_screen = inspector.parse_xml_hierarchy("test_device", login_xml).unwrap();
    let login_texts = login_screen.elements.iter().map(|e| e.text.clone()).collect::<Vec<_>>().join(" ");
    assert!(login_texts.contains("Giriş Yap"));
    assert!(login_texts.contains("Hızlı Giriş"));
}

#[test]
fn test_simple_deterministic_vs_composite_routing() {
    // Simple Action: should parse directly without AI
    let simple_parsed = ActionEngine::parse_turkish_command("Paketler tabı tıklanır.").unwrap();
    assert_eq!(simple_parsed.action_type, ActionType::Tap);
    assert_eq!(simple_parsed.target.as_deref(), Some("Paketler"));

    // Simple Open App: should parse directly
    let open_parsed = ActionEngine::parse_turkish_command("Play Store'u aç").unwrap();
    assert_eq!(open_parsed.action_type, ActionType::Open);
    assert_eq!(open_parsed.target.as_deref(), Some("Play Store"));
}

#[test]
fn test_action_whitelist_and_safety_rejection() {
    let inspector = ScreenInspector::new();
    let sample_xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
    <hierarchy rotation="0">
        <node index="0" text="Ana Sayfa" resource-id="home" class="android.view.View" package="com.sample" bounds="[0,0][1080,2400]" />
    </hierarchy>"#;
    let screen = inspector.parse_xml_hierarchy("test_device", sample_xml).unwrap();

    // Query for an unknown/unsafe element returns TARGET_NOT_FOUND error rather than arbitrary clicking
    let res = ActionEngine::resolve_target(&screen, "UNSAFE_NON_EXISTENT_CONTROL");
    assert!(res.is_err());
    assert_eq!(res.unwrap_err().0, "TARGET_NOT_FOUND");
}
