use ai_mobile_test_studio_lib::android::inspector::ScreenInspector;

#[test]
fn test_non_text_close_icon_hierarchy_detection() {
    let inspector = ScreenInspector::new();

    let xml_snippet = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/container" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <node index="0" text="Ekspres Sipariş" resource-id="com.example.app:id/title" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[100,80][600,180]" />
    <node index="1" text="" resource-id="com.example.app:id/btn_close" class="android.widget.ImageView" package="com.example.app" content-desc="Kapat" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[950,80][1040,170]" />
  </node>
</hierarchy>"#;

    let parsed = inspector.parse_xml_hierarchy("test_device", xml_snippet).expect("Should parse XML");
    assert_eq!(parsed.package_name, "com.example.app");
    
    // Check for close icon element
    let close_btn = parsed.elements.iter().find(|e| {
        e.content_description.to_lowercase().contains("kapat") || e.resource_id.to_lowercase().contains("close")
    });

    assert!(close_btn.is_some(), "Close button should be present in screen hierarchy");
    let btn = close_btn.unwrap();
    assert!(btn.clickable);
    // Bounds in top right (x > 500, y < 400)
    assert!(btn.bounds[0] > 500 && btn.bounds[1] < 400);
}

#[test]
fn test_dialog_modal_hierarchy_and_exit_button() {
    let inspector = ScreenInspector::new();

    let xml_snippet = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/dialog_root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[100,800][980,1600]">
    <node index="0" text="Emin misiniz?" resource-id="com.example.app:id/dialog_title" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[150,850][930,950]" />
    <node index="1" text="Başvurudan çıkmak istediğinize emin misiniz?" resource-id="com.example.app:id/dialog_msg" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[150,960][930,1100]" />
    <node index="2" text="Vazgeç" resource-id="com.example.app:id/btn_cancel" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[150,1400][500,1520]" />
    <node index="3" text="Çıkış" resource-id="com.example.app:id/btn_exit" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[580,1400][930,1520]" />
  </node>
</hierarchy>"#;

    let parsed = inspector.parse_xml_hierarchy("test_device", xml_snippet).expect("Should parse XML");
    
    // Check for dialog elements
    let exit_btn = parsed.elements.iter().find(|e| e.text == "Çıkış" && e.clickable);
    let cancel_btn = parsed.elements.iter().find(|e| e.text == "Vazgeç" && e.clickable);
    let dialog_title = parsed.elements.iter().find(|e| e.text.contains("Emin misiniz"));

    assert!(exit_btn.is_some(), "Çıkış button must be clickable in dialog");
    assert!(cancel_btn.is_some(), "Vazgeç button must be clickable in dialog");
    assert!(dialog_title.is_some(), "Dialog title must be present");
}

#[test]
fn test_loading_indicator_detection_in_screen_hierarchy() {
    let inspector = ScreenInspector::new();

    let xml_snippet = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/loading_container" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <node index="0" text="" resource-id="com.example.app:id/spinner" class="android.widget.ProgressBar" package="com.example.app" content-desc="Lütfen bekleyin" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[480,1100][600,1220]" />
  </node>
</hierarchy>"#;

    let parsed = inspector.parse_xml_hierarchy("test_device", xml_snippet).expect("Should parse XML");
    
    let is_loading = parsed.elements.iter().any(|e| {
        e.class_name.to_lowercase().contains("progressbar") || e.content_description.to_lowercase().contains("lütfen bekleyin")
    });

    assert!(is_loading, "ProgressBar or loading message should trigger loading state");
}
