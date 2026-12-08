use ai_mobile_test_studio_lib::android::inspector::ScreenInspector;

#[test]
fn test_foreground_package_ignores_android_root_wrapper() {
    let inspector = ScreenInspector::new();
    
    // Realistic UIAutomator XML snippet where root node has package="android"
    // but inner app elements belong to "com.example.app"
    let xml_snippet = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="android" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <node index="0" text="" resource-id="com.example.app:id/main_content" class="android.widget.LinearLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
      <node index="0" text="Faturasız Paket Al" resource-id="com.example.app:id/btn_prepaid" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[100,200][500,300]" />
      <node index="1" text="Paket / TL Yükle" resource-id="com.example.app:id/btn_load" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[100,400][500,500]" />
    </node>
  </node>
</hierarchy>"#;

    let parsed = inspector.parse_xml_hierarchy("test_device", xml_snippet).expect("Should parse XML successfully");
    
    // In V0.7.1, package_name must be the app package "com.example.app", NEVER "android"
    assert_eq!(parsed.package_name, "com.example.app");
    assert_ne!(parsed.package_name, "android");
    assert_eq!(parsed.element_count, 4);
}

#[test]
fn test_system_ui_elements_filtered_when_app_present() {
    let inspector = ScreenInspector::new();
    
    let xml_snippet = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.android.systemui" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,100]" />
  <node index="1" text="DemoShop" resource-id="com.example.app:id/title" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,100][1080,2400]" />
</hierarchy>"#;

    let parsed = inspector.parse_xml_hierarchy("test_device", xml_snippet).expect("Should parse XML");
    assert_eq!(parsed.package_name, "com.example.app");
    assert_eq!(parsed.element_count, 2);
}
