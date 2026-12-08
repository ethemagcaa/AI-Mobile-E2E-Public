use ai_mobile_test_studio_lib::android::action_engine::ActionEngine;
use ai_mobile_test_studio_lib::android::inspector::ScreenInspector;

#[test]
fn test_semantic_target_guard_rejection_of_conflicting_siblings() {
    let inspector = ScreenInspector::new();

    // Hierarchy contains "Standart Kargo" button, but the requested target is "Ekspres Sipariş"
    let xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <node index="0" text="Standart Kargo" resource-id="com.example.app:id/btn_standart_kargo" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[100,500][980,650]" />
  </node>
</hierarchy>"#;

    let parsed = inspector.parse_xml_hierarchy("test_device", xml).expect("Parse xml");
    
    // When searching for "Ekspres Sipariş", it should NOT match "Standart Kargo"
    let match_res = ActionEngine::resolve_target(&parsed, "Ekspres Sipariş");
    assert!(
        match_res.is_err(),
        "Ekspres Sipariş query MUST NOT resolve to conflicting sibling Standart Kargo!"
    );
}

#[test]
fn test_exact_and_normalized_matching_still_works_for_target() {
    let inspector = ScreenInspector::new();

    let xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <node index="0" text="Ekspres Sipariş" resource-id="com.example.app:id/btn_ekspres_siparis" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[100,500][980,650]" />
  </node>
</hierarchy>"#;

    let parsed = inspector.parse_xml_hierarchy("test_device", xml).expect("Parse xml");
    let match_res = ActionEngine::resolve_target(&parsed, "Ekspres Sipariş").expect("Should resolve Ekspres Sipariş");
    assert_eq!(match_res.element.text, "Ekspres Sipariş");
    assert!(match_res.confidence_score >= 90);
}

#[test]
fn test_case3_target_button_on_subscreen() {
    let inspector = ScreenInspector::new();

    // Case 3 Sub-screen: "Ekspres Sipariş" screen with "Başla" button
    let xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <node index="0" text="Ekspres Sipariş" resource-id="com.example.app:id/toolbar_title" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,100][600,180]" />
    <node index="1" text="Başla" resource-id="com.example.app:id/btn_start" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[100,2000][980,2150]" />
  </node>
</hierarchy>"#;

    let parsed = inspector.parse_xml_hierarchy("test_device", xml).expect("Parse xml");
    let match_res = ActionEngine::resolve_target(&parsed, "Başla").expect("Should resolve Başla button");
    assert_eq!(match_res.element.text, "Başla");
    assert!(match_res.element.clickable);
    assert_eq!(match_res.element.bounds, [100, 2000, 980, 2150]);
}
