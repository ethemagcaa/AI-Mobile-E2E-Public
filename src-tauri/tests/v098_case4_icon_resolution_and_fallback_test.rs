use ai_mobile_test_studio_lib::android::action_engine::ActionEngine;
use ai_mobile_test_studio_lib::android::inspector::ScreenInspector;

#[test]
fn test_case4_close_icon_resolution_and_dialog_verification() {
    let inspector = ScreenInspector::new();

    // Screen 1: "Ekspres Sipariş" form screen with top-right Close (X) icon
    let xml_ekspres_siparis_form = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <!-- Header Bar with Close Icon -->
    <node index="0" text="" resource-id="com.example.app:id/header_bar" class="android.view.ViewGroup" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,80][1080,220]">
      <node index="0" text="Ekspres Sipariş" resource-id="com.example.app:id/tv_title" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[100,110][700,190]" />
      <!-- Close (X) button at top right -->
      <node index="1" text="" resource-id="com.example.app:id/btn_close" class="android.widget.ImageButton" package="com.example.app" content-desc="Kapat" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" selected="false" bounds="[940,90][1050,200]" />
    </node>

    <!-- Body Content -->
    <node index="1" text="" resource-id="com.example.app:id/content_body" class="android.widget.LinearLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,220][1080,2400]">
      <node index="0" text="Telefon Numaranızı Paylaşın" resource-id="com.example.app:id/tv_subheading" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,300][900,380]" />
      <node index="1" text="" resource-id="com.example.app:id/et_phone" class="android.widget.EditText" package="com.example.app" content-desc="GSM Numarası" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" selected="false" bounds="[50,420][1030,550]" />
    </node>
  </node>
</hierarchy>"#;

    let parsed_screen = inspector.parse_xml_hierarchy("test_device", xml_ekspres_siparis_form).expect("Parse xml hierarchy");

    // 1. Target Query Cleaning for "Ekspres Sipariş ekranında çarpı butonuna basılır."
    let test_step = "Ekspres Sipariş ekranında çarpı butonuna basılır.";
    let cleaned_target = ActionEngine::clean_target_query(test_step);
    println!("Cleaned Target: '{}'", cleaned_target);

    // 2. Resolve Close button on screen
    let close_btn = parsed_screen.elements.iter().find(|e| {
        let res = ActionEngine::normalize_turkish(&e.resource_id);
        let desc = ActionEngine::normalize_turkish(&e.content_description);
        let is_top = e.bounds[1] < 600;
        let has_close_cue = res.contains("close") || res.contains("kapat") || desc.contains("kapat") || desc.contains("close");
        e.visible && e.clickable && is_top && has_close_cue
    });

    assert!(close_btn.is_some(), "Close button must be found via accessibility/resource-id");
    let cb = close_btn.unwrap();
    assert_eq!(cb.bounds, [940, 90, 1050, 200]);

    // 3. Screen 2: Post-tap confirmation dialog
    let xml_dialog_screen = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <!-- Modal Dialog -->
    <node index="0" text="" resource-id="com.example.app:id/dialog_container" class="android.widget.LinearLayout" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[100,900][980,1500]">
      <node index="0" text="Emin misiniz?" resource-id="com.example.app:id/dialog_title" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[150,950][930,1050]" />
      <node index="1" text="İşleminiz iptal edilecek. Devam etmek istiyor musunuz?" resource-id="com.example.app:id/dialog_msg" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[150,1080][930,1250]" />
      <node index="2" text="Vazgeç" resource-id="com.example.app:id/btn_cancel" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" selected="false" bounds="[150,1300][500,1450]" />
      <node index="3" text="Evet" resource-id="com.example.app:id/btn_confirm" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" selected="false" bounds="[580,1300][930,1450]" />
    </node>
  </node>
</hierarchy>"#;

    let parsed_dialog = inspector.parse_xml_hierarchy("test_device", xml_dialog_screen).expect("Parse dialog xml");

    // Verify dialog title "Emin misiniz?"
    let dialog_title = parsed_dialog.elements.iter().find(|e| {
        ActionEngine::normalize_turkish(&e.text).contains("emin misiniz")
    });

    assert!(dialog_title.is_some(), "Confirmation dialog 'Emin misiniz?' must be verified on screen");
}
