use ai_mobile_test_studio_lib::android::action_engine::ActionEngine;
use ai_mobile_test_studio_lib::android::inspector::ScreenInspector;

#[test]
fn test_v097_high_dpi_heading_association_and_screenmap_parity() {
    let inspector = ScreenInspector::new();

    // High DPI screen layout where heading is 420px above container
    let xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <!-- Top Hero Banner Carousel -->
    <node index="0" text="" resource-id="com.example.app:id/hero_slider" class="androidx.viewpager2.widget.ViewPager2" package="com.example.app" content-desc="Fırsatlar" clickable="false" enabled="true" focusable="false" focused="false" scrollable="true" selected="false" bounds="[0,100][1080,800]">
      <node index="0" text="Fırsatlar" resource-id="com.example.app:id/b1" class="android.widget.ImageView" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,100][1080,800]" />
    </node>

    <!-- Section Heading positioned at y=1500 (distance 420px to container top y=1920) -->
    <node index="1" text="MİSAFİR İŞLEMLER" resource-id="com.example.app:id/guest_section_header" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,1500][600,1580]" />

    <!-- Misafir İşlemler Carousel at y=1920..2300 -->
    <node index="2" text="" resource-id="com.example.app:id/guest_recycler" class="androidx.recyclerview.widget.RecyclerView" package="com.example.app" content-desc="MİSAFİR İŞLEMLER" clickable="false" enabled="true" focusable="false" focused="false" scrollable="true" selected="false" bounds="[0,1920][1080,2300]">
      <node index="0" text="Standart Kargo" resource-id="com.example.app:id/c1" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,1940][450,2280]" />
      <node index="1" text="Ekspres Sipariş" resource-id="com.example.app:id/c2" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[500,1940][900,2280]" />
    </node>
  </node>
</hierarchy>"#;

    let parsed = inspector.parse_xml_hierarchy("test_device", xml).expect("Parse xml hierarchy");
    assert_eq!(parsed.elements.len(), 7);

    let scrollables: Vec<_> = parsed
        .elements
        .iter()
        .filter(|e| e.scrollable || e.class_name.contains("RecyclerView") || e.class_name.contains("ViewPager"))
        .collect();
    assert_eq!(scrollables.len(), 2, "There must be exactly 2 scrollable containers");

    // Container #2 is guest carousel
    let guest_container = scrollables[1];
    assert_eq!(guest_container.bounds, [0, 1920, 1080, 2300]);
    assert_eq!(
        ActionEngine::normalize_turkish(&guest_container.content_description),
        ActionEngine::normalize_turkish("Misafir İşlemler")
    );
}
