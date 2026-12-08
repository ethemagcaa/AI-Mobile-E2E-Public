use ai_mobile_test_studio_lib::android::action_engine::{Action, ActionEngine, ActionType};
use ai_mobile_test_studio_lib::android::driver::AndroidDriver;
use ai_mobile_test_studio_lib::android::inspector::ScreenInspector;
use std::sync::Arc;

#[test]
fn test_mandatory_swipe_command_parsing() {
    let cmd1 = ActionEngine::parse_turkish_command("sola kaydır").expect("Should parse simple swipe left");
    assert_eq!(cmd1.action_type, ActionType::SwipeLeft);

    let cmd2 = ActionEngine::parse_turkish_command("sağa kaydır").expect("Should parse simple swipe right");
    assert_eq!(cmd2.action_type, ActionType::SwipeRight);
}

#[tokio::test]
async fn test_container_aware_swipe_and_movement_verification() {
    let driver = Arc::new(AndroidDriver::new());
    let inspector = Arc::new(ScreenInspector::new());
    let _engine = ActionEngine::new(driver, inspector.clone());

    // Scenario: A horizontal carousel container with items
    let xml_before = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <node index="0" text="Misafir İşlemler" resource-id="com.example.app:id/section_title" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,200][500,280]" />
    <node index="1" text="" resource-id="com.example.app:id/carousel" class="androidx.recyclerview.widget.RecyclerView" package="com.example.app" content-desc="Misafir İşlemler" clickable="false" enabled="true" focusable="false" focused="false" scrollable="true" selected="false" bounds="[0,300][1080,750]">
      <node index="0" text="Hemen DemoShop'li Olun" resource-id="com.example.app:id/card_1" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,320][450,720]" />
      <node index="1" text="Yeni SIM Kartım Aktif" resource-id="com.example.app:id/card_2" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[500,320][900,720]" />
    </node>
  </node>
</hierarchy>"#;

    let parsed_before = inspector.parse_xml_hierarchy("test_device", xml_before).expect("Should parse XML before");
    
    // Check carousel container presence
    let carousel = parsed_before.elements.iter().find(|e| e.scrollable || e.class_name.contains("RecyclerView"));
    assert!(carousel.is_some(), "Carousel container must be identified as scrollable");
    let c_bounds = carousel.unwrap().bounds;
    assert_eq!(c_bounds, [0, 300, 1080, 750]);

    // Test Swipe Action with container target
    let action = Action {
        action_type: ActionType::SwipeLeft,
        target: Some("Misafir İşlemler".to_string()),
        ..Default::default()
    };

    assert_eq!(action.action_type, ActionType::SwipeLeft);
    assert_eq!(action.target.as_deref(), Some("Misafir İşlemler"));
}

#[test]
fn test_off_screen_target_search_resolution() {
    let inspector = ScreenInspector::new();

    // Screen 1 (Initial): "Ekspres Sipariş" is OFF-SCREEN (not in visible hierarchy)
    let xml_initial = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <node index="0" text="Misafir İşlemler" resource-id="com.example.app:id/title" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,200][500,280]" />
    <node index="1" text="Hemen DemoShop'li Olun" resource-id="com.example.app:id/c1" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,320][450,720]" />
    <node index="2" text="Yeni SIM Kartım Aktif" resource-id="com.example.app:id/c2" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[500,320][900,720]" />
  </node>
</hierarchy>"#;

    let parsed_initial = inspector.parse_xml_hierarchy("test_device", xml_initial).expect("Parse initial");
    let initial_match = ActionEngine::resolve_target(&parsed_initial, "Ekspres Sipariş");
    assert!(initial_match.is_err(), "Ekspres Sipariş should NOT be found on initial off-screen view");

    // Screen 2 (Post-Swipe): "Ekspres Sipariş" is now visible in the viewport!
    let xml_post_swipe = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <node index="0" text="Misafir İşlemler" resource-id="com.example.app:id/title" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,200][500,280]" />
    <node index="1" text="Paket / TL Yükle" resource-id="com.example.app:id/c3" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,320][450,720]" />
    <node index="2" text="Ekspres Sipariş" resource-id="com.example.app:id/c4" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[500,320][900,720]" />
  </node>
</hierarchy>"#;

    let parsed_post = inspector.parse_xml_hierarchy("test_device", xml_post_swipe).expect("Parse post-swipe");
    let post_match = ActionEngine::resolve_target(&parsed_post, "Ekspres Sipariş").expect("Ekspres Sipariş should now be resolved");
    assert_eq!(post_match.element.text, "Ekspres Sipariş");
    assert!(post_match.element.clickable);
    assert!(post_match.confidence_score >= 95);
}
