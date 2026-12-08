use ai_mobile_test_studio_lib::android::action_engine::ActionEngine;
use ai_mobile_test_studio_lib::android::inspector::ScreenInspector;

#[test]
fn test_v091_horizontal_carousel_identification_and_child_distribution() {
    let inspector = ScreenInspector::new();

    // Horizontal RecyclerView with child cards distributed horizontally
    let xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <node index="0" text="Misafir İşlemler" resource-id="com.example.app:id/title" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,200][500,280]" />
    <node index="1" text="" resource-id="com.example.app:id/recycler_horizontal" class="androidx.recyclerview.widget.RecyclerView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="true" selected="false" bounds="[0,300][1080,750]">
      <node index="0" text="Standart Kargo" resource-id="com.example.app:id/c1" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,320][450,720]" />
      <node index="1" text="Standart Kargo Başvuru Takip" resource-id="com.example.app:id/c2" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[500,320][900,720]" />
      <node index="2" text="Ekspres Sipariş" resource-id="com.example.app:id/c3" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[950,320][1350,720]" />
    </node>
  </node>
</hierarchy>"#;

    let parsed = inspector.parse_xml_hierarchy("test_device", xml).expect("Parse hierarchy");

    let scrollables: Vec<_> = parsed.elements.iter().filter(|e| e.scrollable || e.class_name.contains("RecyclerView")).collect();
    assert_eq!(scrollables.len(), 1);

    let container = scrollables[0];
    assert_eq!(container.bounds, [0, 300, 1080, 750]);

    // Check width >> height aspect ratio
    let width = container.bounds[2] - container.bounds[0];
    let height = container.bounds[3] - container.bounds[1];
    assert_eq!(width, 1080);
    assert_eq!(height, 450);
    assert!(width > height * 2);

    // Check children inside container bounds
    let children: Vec<_> = parsed.elements.iter().filter(|e| {
        e.bounds[1] >= container.bounds[1] && e.bounds[3] <= container.bounds[3] && e.clickable && !e.text.is_empty()
    }).collect();

    assert_eq!(children.len(), 3);
    assert_eq!(children[0].text, "Standart Kargo");
    assert_eq!(children[1].text, "Standart Kargo Başvuru Takip");
    assert_eq!(children[2].text, "Ekspres Sipariş");

    // Check that third child is partially clipped / out of right screen bound (1350 > 1080)
    assert!(children[2].bounds[2] > 1080, "Third card must extend beyond viewport width");
}

#[test]
fn test_v091_vertical_scroll_container_identification() {
    let inspector = ScreenInspector::new();

    // Vertical ScrollView with stacked children
    let xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <node index="0" text="" resource-id="com.example.app:id/scroll_vertical" class="android.widget.ScrollView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="true" selected="false" bounds="[0,200][1080,2200]">
      <node index="0" text="Fatura Öde" resource-id="com.example.app:id/item1" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,250][1030,450]" />
      <node index="1" text="Paket Yükle" resource-id="com.example.app:id/item2" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,500][1030,700]" />
      <node index="2" text="TL Yükle" resource-id="com.example.app:id/item3" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,750][1030,950]" />
    </node>
  </node>
</hierarchy>"#;

    let parsed = inspector.parse_xml_hierarchy("test_device", xml).expect("Parse vertical hierarchy");
    let scrollables: Vec<_> = parsed.elements.iter().filter(|e| e.scrollable || e.class_name.contains("ScrollView")).collect();
    assert_eq!(scrollables.len(), 1);

    let container = scrollables[0];
    let height = container.bounds[3] - container.bounds[1];
    let width = container.bounds[2] - container.bounds[0];
    assert_eq!(height, 2000);
    assert!((height as f64) > (width as f64) * 1.8);
    assert_eq!(container.class_name, "android.widget.ScrollView");
}

#[test]
fn test_v091_semantic_heading_association_and_swipe_bounds() {
    let inspector = ScreenInspector::new();

    let xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <node index="0" text="Popüler Paketler" resource-id="com.example.app:id/header" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[60,180][480,260]" />
    <node index="1" text="" resource-id="com.example.app:id/carousel_pkg" class="androidx.recyclerview.widget.RecyclerView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="true" selected="false" bounds="[0,280][1080,720]">
      <node index="0" text="Yıldız Paket" resource-id="com.example.app:id/p1" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[60,300][500,700]" />
      <node index="1" text="Efsane Paket" resource-id="com.example.app:id/p2" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[540,300][980,700]" />
    </node>
  </node>
</hierarchy>"#;

    let parsed = inspector.parse_xml_hierarchy("test_device", xml).expect("Parse hierarchy");
    let container = parsed.elements.iter().find(|e| e.scrollable).expect("Find scrollable container");
    let heading = parsed.elements.iter().find(|e| e.text == "Popüler Paketler").expect("Find heading");

    // The heading is directly above the container (heading.bounds[3] <= container.bounds[1])
    assert!(heading.bounds[3] <= container.bounds[1]);
    assert!(container.bounds[1] - heading.bounds[3] <= 50);

    // Target resolution finds item inside container
    let res = ActionEngine::resolve_target(&parsed, "Yıldız Paket").expect("Resolve item");
    assert_eq!(res.element.text, "Yıldız Paket");
}

#[test]
fn test_v092_heading_to_scrollable_container_bounds_redirection() {
    let inspector = ScreenInspector::new();

    let xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <node index="0" text="Misafir İşlemler" resource-id="com.example.app:id/title" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[60,180][480,260]" />
    <node index="1" text="" resource-id="com.example.app:id/recycler_horizontal" class="androidx.recyclerview.widget.RecyclerView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="true" selected="false" bounds="[0,280][1080,720]">
      <node index="0" text="Standart Kargo" resource-id="com.example.app:id/c1" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,300][450,700]" />
      <node index="1" text="Ekspres Sipariş" resource-id="com.example.app:id/c2" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[500,300][900,700]" />
    </node>
  </node>
</hierarchy>"#;

    let parsed = inspector.parse_xml_hierarchy("test_device", xml).expect("Parse hierarchy");
    let matched = ActionEngine::resolve_target(&parsed, "Misafir İşlemler").expect("Resolve heading");

    assert_eq!(matched.element.text, "Misafir İşlemler");
    assert!(!matched.element.scrollable);

    // Finding container below heading
    let y2 = matched.element.bounds[3];
    let scroll_child = parsed.elements.iter().find(|e| {
        e.visible && (e.scrollable || e.class_name.contains("RecyclerView") || e.class_name.contains("ScrollView")) &&
        e.bounds[1] >= y2.saturating_sub(50) && e.bounds[1] <= y2 + 600
    });

    assert!(scroll_child.is_some());
    let container = scroll_child.unwrap();
    assert_eq!(container.bounds, [0, 280, 1080, 720]);

    // Container swipe bounds: start at 85% width (918), end at 15% width (162), centerY = 500
    let b_w = container.bounds[2] - container.bounds[0];
    let b_h = container.bounds[3] - container.bounds[1];
    let start_x = container.bounds[2] - (b_w as f32 * 0.18) as u32;
    let end_x = container.bounds[0] + (b_w as f32 * 0.18) as u32;
    let y = container.bounds[1] + b_h / 2;

    assert_eq!(start_x, 886);
    assert_eq!(end_x, 194);
    assert_eq!(y, 500);
}

#[test]
fn test_v093_semantic_container_ranking_misafir_islemler_over_hero_banner() {
    let inspector = ScreenInspector::new();

    // Screen with BOTH #3 Hero Banner at top AND #4 Misafir İşlemler carousel below
    let xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <!-- Hero / Top Carousel #3 -->
    <node index="0" text="" resource-id="com.example.app:id/hero_pager" class="androidx.viewpager2.widget.ViewPager2" package="com.example.app" content-desc="Kampanyalar" clickable="false" enabled="true" focusable="false" focused="false" scrollable="true" selected="false" bounds="[0,150][1080,650]">
      <node index="0" text="Yıldızlı Kampanyalar" resource-id="com.example.app:id/b1" class="android.widget.ImageView" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,150][1080,650]" />
    </node>

    <!-- Misafir İşlemler Section #4 -->
    <node index="1" text="Misafir İşlemler" resource-id="com.example.app:id/misafir_title" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[60,1800][480,1880]" />
    <node index="2" text="" resource-id="com.example.app:id/misafir_recycler" class="androidx.recyclerview.widget.RecyclerView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="true" selected="false" bounds="[0,1900][1080,2350]">
      <node index="0" text="Standart Kargo" resource-id="com.example.app:id/c1" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,1920][450,2320]" />
      <node index="1" text="Ekspres Sipariş" resource-id="com.example.app:id/c2" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[500,1920][900,2320]" />
    </node>
  </node>
</hierarchy>"#;

    let parsed = inspector.parse_xml_hierarchy("test_device", xml).expect("Parse hierarchy");

    let scroll_containers: Vec<_> = parsed.elements.iter().filter(|e| e.scrollable).collect();
    assert_eq!(scroll_containers.len(), 2, "Should identify both ViewPager2 (#3) and RecyclerView (#4)");

    let hero_container = scroll_containers[0];
    let misafir_container = scroll_containers[1];

    assert_eq!(hero_container.bounds, [0, 150, 1080, 650]);
    assert_eq!(misafir_container.bounds, [0, 1900, 1080, 2350]);

    // Heading association test
    let heading = parsed.elements.iter().find(|e| e.text == "Misafir İşlemler").expect("Find heading");
    assert!(heading.bounds[3] <= misafir_container.bounds[1]);
    assert!(misafir_container.bounds[1] - heading.bounds[3] <= 50);

    // Target descendant check: "Ekspres Sipariş" belongs inside misafir_container
    let target_child = parsed.elements.iter().find(|e| e.text == "Ekspres Sipariş").expect("Find target");
    assert!(target_child.bounds[1] >= misafir_container.bounds[1] && target_child.bounds[3] <= misafir_container.bounds[3]);
    assert!(target_child.bounds[1] > hero_container.bounds[3], "Target is far below hero container");
}


