use super::models::*;

pub struct TestDataResolver;

/// Alfanümerik ve Türkçe karakterleri normalize ederek karşılaştırma anahtarı üretir.
/// Örn: "GUEST_USER" -> "guestuser", "Diğer Profil" -> "digerprofil"
pub fn normalize_token(s: &str) -> String {
    s.trim()
        .to_lowercase()
        .chars()
        .map(|c| match c {
            'ı' | 'İ' => 'i',
            'ş' | 'Ş' => 's',
            'ğ' | 'Ğ' => 'g',
            'ü' | 'Ü' => 'u',
            'ö' | 'Ö' => 'o',
            'ç' | 'Ç' => 'c',
            _ => c,
        })
        .filter(|c| c.is_alphanumeric())
        .collect::<String>()
}

/// Masks phone / account numbers according to the privacy standard.
/// Example: "05550000001" -> "05******01", "5550000001" -> "55******01"
pub fn mask_msisdn(val: &str) -> String {
    let clean: String = val.chars().filter(|c| c.is_digit(10)).collect();
    if clean.len() >= 7 {
        let prefix = &clean[..2];
        let suffix = &clean[clean.len() - 2..];
        format!("{}******{}", prefix, suffix)
    } else if !clean.is_empty() {
        "******".to_string()
    } else {
        String::new()
    }
}

#[derive(Debug, Clone)]
struct MatchCandidate {
    record: TestDataRecord,
    score: f32,
    method: String,
    reason: String,
}

impl TestDataResolver {
    /// Maskeleme fonksiyonu (public)
    pub fn mask_sensitive_msisdn(val: &str) -> String {
        mask_msisdn(val)
    }

    /// Bir test suite için mevcut TestDataRecord listesi üzerinden en uygun eşleştirmeyi çözümler.
    pub fn resolve_binding_for_suite(
        suite_name: &str,
        _suite_sheet: &str,
        manual_binding_key: Option<&str>,
        test_data_records: &[TestDataRecord],
    ) -> TestDataBinding {
        if test_data_records.is_empty() {
            return TestDataBinding {
                status: BindingStatus::Unresolved,
                binding_method: "UNRESOLVED".to_string(),
                confidence: 0.0,
                ..Default::default()
            };
        }

        // 1. Manuel seçim varsa (Kullanıcı elle seçtiyse)
        if let Some(manual_key) = manual_binding_key {
            let clean_manual = normalize_token(manual_key);
            if let Some(matched) = test_data_records.iter().find(|r| {
                r.id == manual_key
                    || r.key == manual_key
                    || normalize_token(&r.key) == clean_manual
            }) {
                let masked = matched.masked_msisdn.clone().or_else(|| {
                    matched.msisdn.as_ref().map(|m| mask_msisdn(m))
                });

                return TestDataBinding {
                    status: BindingStatus::Manual,
                    source_sheet: matched.source_sheet.clone(),
                    profile_key: Some(matched.key.clone()),
                    profile: matched.profile.clone().or_else(|| Some(matched.key.clone())),
                    sub_profile: matched.sub_profile.clone(),
                    record_id: Some(matched.id.clone()),
                    masked_msisdn: masked,
                    raw_msisdn: matched.msisdn.clone(),
                    msisdn: matched.msisdn.clone(),
                    binding_mode: Some("MANUAL".to_string()),
                    binding_method: "MANUAL".to_string(),
                    confidence: 1.0,
                    ..Default::default()
                };
            }
        }

        let norm_suite = normalize_token(suite_name);

        // 1.1 Non-Login Suite Tespiti: Doğrudan bu isimde kayıtlı profil yoksa test datası aranmaz
        let has_exact_record = test_data_records.iter().any(|r| {
            let k = normalize_token(&r.key);
            let p = r.profile.as_deref().map(normalize_token).unwrap_or_default();
            (!k.is_empty() && k == norm_suite) || (!p.is_empty() && p == norm_suite)
        });

        if !has_exact_record
            && (norm_suite.contains("nonlogin")
                || norm_suite.contains("nologin")
                || norm_suite.contains("girissiz")
                || norm_suite.contains("oturumsuz"))
        {
            return TestDataBinding {
                status: BindingStatus::NotRequired,
                binding_mode: Some("NOT_REQUIRED".to_string()),
                binding_method: "NOT_REQUIRED".to_string(),
                confidence: 1.0,
                ..Default::default()
            };
        }

        let mut scored_candidates: Vec<MatchCandidate> = Vec::new();
        let stop_words = ["non", "login", "guest", "test", "suite", "case", "senaryo", "adim", "no", "sayfa", "ekran", "oturum", "ve", "ile", "veya", "icin"];

        // 2. Her test datası kaydı için benzerlik ve uyumluluk puanı hesapla
        for record in test_data_records {
            let norm_key = normalize_token(&record.key);
            let norm_profile = record.profile.as_deref().map(normalize_token).unwrap_or_default();
            let norm_subprofile = record.sub_profile.as_deref().map(normalize_token).unwrap_or_default();

            let mut score = 0.0f32;
            let mut method = String::new();
            let mut reason = String::new();

            // Kriter 1: Exact Normalized Profile Match (Örn: "GUEST_USER" == "guestuser")
            if (!norm_key.is_empty() && norm_suite == norm_key)
                || (!norm_profile.is_empty() && norm_suite == norm_profile)
            {
                score = 1.0;
                method = "EXACT_NORMALIZED_PROFILE".to_string();
                reason = format!("Suite '{}' ile profil '{}' tam eşleşti", suite_name, record.key);
            }
            // Kriter 2: Profile / Subprofile Match (Örn: "POSTPAID" veya "Diğer Operatör" içeren suite)
            else if (!norm_key.is_empty() && (norm_suite.contains(&norm_key) || norm_key.contains(&norm_suite)))
                || (!norm_profile.is_empty() && (norm_suite.contains(&norm_profile) || norm_profile.contains(&norm_suite)))
                || (!norm_subprofile.is_empty() && (norm_suite.contains(&norm_subprofile) || norm_subprofile.contains(&norm_suite)))
            {
                score = 0.85;
                method = "PROFILE_SUBPROFILE_MATCH".to_string();
                reason = format!("Suite '{}' ile profil/alt profil '{}' kısmi eşleşti", suite_name, record.key);
            }
            // Kriter 3: Token Match (Kelime bazlı eşleşme - stop words hariç)
            else {
                let suite_words: Vec<&str> = suite_name.split_whitespace().collect();
                let has_word_match = suite_words.iter().any(|w| {
                    let nw = normalize_token(w);
                    if nw.len() <= 3 || stop_words.contains(&nw.as_str()) {
                        return false;
                    }
                    norm_key.contains(&nw) || norm_profile.contains(&nw) || norm_subprofile.contains(&nw)
                });

                if has_word_match {
                    score = 0.70;
                    method = "TOKEN_MATCH".to_string();
                    reason = format!("Suite '{}' ile profil '{}' kelime bazında eşleşti", suite_name, record.key);
                }
            }

            if score >= 0.70 {
                scored_candidates.push(MatchCandidate {
                    record: record.clone(),
                    score,
                    method,
                    reason,
                });
            }
        }

        // Puanlara göre azalan sırala
        scored_candidates.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));

        // Adayları UI/Candidate formatına çevir
        let all_candidates_view: Vec<TestDataCandidate> = scored_candidates
            .iter()
            .map(|c| TestDataCandidate {
                record_id: c.record.id.clone(),
                key: c.record.key.clone(),
                profile: c.record.profile.clone().or_else(|| Some(c.record.key.clone())),
                sub_profile: c.record.sub_profile.clone(),
                masked_msisdn: c.record.masked_msisdn.clone().unwrap_or_else(|| "******".to_string()),
                confidence: c.score,
                reason: c.reason.clone(),
            })
            .collect();

        // 3. Eşleşme Değerlendirmesi:
        // 3. Eşleşme Değerlendirmesi:
        // A) Exact Matches (score == 1.0)
        let exact_matches: Vec<&MatchCandidate> = scored_candidates.iter().filter(|c| c.score >= 0.99).collect();
        if exact_matches.len() == 1 {
            let best = exact_matches[0];
            return TestDataBinding {
                status: BindingStatus::AutoBound,
                source_sheet: best.record.source_sheet.clone(),
                profile_key: Some(best.record.key.clone()),
                profile: best.record.profile.clone().or_else(|| Some(best.record.key.clone())),
                sub_profile: best.record.sub_profile.clone(),
                record_id: Some(best.record.id.clone()),
                masked_msisdn: best.record.masked_msisdn.clone(),
                raw_msisdn: best.record.msisdn.clone(),
                msisdn: best.record.msisdn.clone(),
                binding_mode: Some("AUTO".to_string()),
                binding_method: best.method.clone(),
                confidence: best.score,
                candidates: all_candidates_view,
                ..Default::default()
            };
        } else if exact_matches.len() > 1 {
            // Birden fazla tam eşleşme varsa rastgele seçme -> AMBIGUOUS_DATA
            return TestDataBinding {
                status: BindingStatus::AmbiguousData,
                source_sheet: exact_matches[0].record.source_sheet.clone(),
                profile: exact_matches[0].record.profile.clone().or_else(|| Some(exact_matches[0].record.key.clone())),
                binding_method: "AMBIGUOUS".to_string(),
                confidence: exact_matches[0].score,
                candidates: all_candidates_view,
                ..Default::default()
            };
        }

        // B) Profile / Subprofile Matches (score >= 0.70)
        if !scored_candidates.is_empty() {
            let top_score = scored_candidates[0].score;
            let top_candidates: Vec<&MatchCandidate> = scored_candidates
                .iter()
                .filter(|c| (c.score - top_score).abs() < 0.05)
                .collect();

            if top_candidates.len() == 1 {
                let best = top_candidates[0];
                return TestDataBinding {
                    status: BindingStatus::AutoBound,
                    source_sheet: best.record.source_sheet.clone(),
                    profile_key: Some(best.record.key.clone()),
                    profile: best.record.profile.clone().or_else(|| Some(best.record.key.clone())),
                    sub_profile: best.record.sub_profile.clone(),
                    record_id: Some(best.record.id.clone()),
                    masked_msisdn: best.record.masked_msisdn.clone(),
                    raw_msisdn: best.record.msisdn.clone(),
                    msisdn: best.record.msisdn.clone(),
                    binding_mode: Some("AUTO".to_string()),
                    binding_method: best.method.clone(),
                    confidence: best.score,
                    candidates: all_candidates_view,
                    ..Default::default()
                };
            } else {
                return TestDataBinding {
                    status: BindingStatus::AmbiguousData,
                    source_sheet: top_candidates[0].record.source_sheet.clone(),
                    profile: top_candidates[0].record.profile.clone().or_else(|| Some(top_candidates[0].record.key.clone())),
                    binding_method: "AMBIGUOUS".to_string(),
                    confidence: top_score,
                    candidates: all_candidates_view,
                    ..Default::default()
                };
            }
        }

        // C) Kriter 4: Unique Compatible Record (Dosyadaki tek test datası ise)
        if test_data_records.len() == 1 {
            let single = &test_data_records[0];
            return TestDataBinding {
                status: BindingStatus::AutoBound,
                source_sheet: single.source_sheet.clone(),
                profile_key: Some(single.key.clone()),
                profile: single.profile.clone().or_else(|| Some(single.key.clone())),
                sub_profile: single.sub_profile.clone(),
                record_id: Some(single.id.clone()),
                masked_msisdn: single.masked_msisdn.clone(),
                raw_msisdn: single.msisdn.clone(),
                msisdn: single.msisdn.clone(),
                binding_mode: Some("AUTO".to_string()),
                binding_method: "UNIQUE_COMPATIBLE_RECORD".to_string(),
                confidence: 0.60,
                ..Default::default()
            };
        }

        // D) Kriter 5: Unresolved
        TestDataBinding {
            status: BindingStatus::Unresolved,
            binding_method: "UNRESOLVED".to_string(),
            confidence: 0.0,
            ..Default::default()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn make_test_record(id: &str, key: &str, sub: Option<&str>, phone: &str, sheet: &str) -> TestDataRecord {
        let mut fields = HashMap::new();
        fields.insert("msisdn".to_string(), phone.to_string());
        if let Some(s) = sub {
            fields.insert("sub_profile".to_string(), s.to_string());
        }

        TestDataRecord {
            id: id.to_string(),
            key: key.to_string(),
            source_sheet: Some(sheet.to_string()),
            profile: Some(key.to_string()),
            sub_profile: sub.map(|s| s.to_string()),
            msisdn: Some(phone.to_string()),
            masked_msisdn: Some(mask_msisdn(phone)),
            fields,
        }
    }

    #[test]
    fn test_msisdn_masking() {
        assert_eq!(mask_msisdn("05550000002"), "05******02");
        assert_eq!(mask_msisdn("5550000001"), "55******01");
        assert_eq!(mask_msisdn("555 123 45 67"), "55******67");
    }

    #[test]
    fn test_exact_normalized_match_guest_profile() {
        let records = vec![
            make_test_record("TD-001", "GUEST_PROFILE", Some("Diğer Operatör"), "05550000001", "Yüzde"),
            make_test_record("TD-002", "POSTPAID", Some("Bireysel"), "05550000002", "Yüzde"),
        ];

        let binding = TestDataResolver::resolve_binding_for_suite("GUEST PROFILE", "GUEST PROFILE", None, &records);
        assert_eq!(binding.status, BindingStatus::AutoBound);
        assert_eq!(binding.binding_method, "EXACT_NORMALIZED_PROFILE");
        assert_eq!(binding.profile, Some("GUEST_PROFILE".to_string()));
        assert_eq!(binding.sub_profile, Some("Diğer Operatör".to_string()));
        assert_eq!(binding.masked_msisdn, Some("05******01".to_string()));
        assert_eq!(binding.source_sheet, Some("Yüzde".to_string()));
        assert_eq!(binding.confidence, 1.0);
    }

    #[test]
    fn test_unique_compatible_record() {
        let records = vec![
            make_test_record("TD-001", "GENEL_USER", None, "05550000008", "TestData"),
        ];

        let binding = TestDataResolver::resolve_binding_for_suite("Sepet_Akislari", "Sepet_Akislari", None, &records);
        assert_eq!(binding.status, BindingStatus::AutoBound);
        assert_eq!(binding.binding_method, "UNIQUE_COMPATIBLE_RECORD");
        assert_eq!(binding.record_id, Some("TD-001".to_string()));
        assert_eq!(binding.masked_msisdn, Some("05******08".to_string()));
    }

    #[test]
    fn test_ambiguous_data_multiple_candidates() {
        let records = vec![
            make_test_record("TD-001", "GUEST_PROFILE", Some("Diğer Operatör A"), "05550000005", "Yüzde"),
            make_test_record("TD-002", "GUEST_PROFILE", Some("Diğer Operatör B"), "05550000006", "Yüzde"),
        ];

        let binding = TestDataResolver::resolve_binding_for_suite("GUEST PROFILE", "GUEST PROFILE", None, &records);
        assert_eq!(binding.status, BindingStatus::AmbiguousData);
        assert_eq!(binding.binding_method, "AMBIGUOUS");
        assert_eq!(binding.candidates.len(), 2);
    }

    #[test]
    fn test_unresolved_no_match() {
        let records = vec![
            make_test_record("TD-001", "POSTPAID", None, "05550000004", "Yüzde"),
            make_test_record("TD-002", "PREPAID", None, "05550000007", "Yüzde"),
        ];

        let binding = TestDataResolver::resolve_binding_for_suite("CUSTOM_PROFILE", "CUSTOM_PROFILE", None, &records);
        assert_eq!(binding.status, BindingStatus::Unresolved);
        assert_eq!(binding.binding_method, "UNRESOLVED");
    }

    #[test]
    fn test_non_login_suite_not_required() {
        let records = vec![
            make_test_record("TD-001", "GUEST_PROFILE", Some("Diğer Operatör"), "05550000001", "Yüzde"),
            make_test_record("TD-002", "POSTPAID", Some("Bireysel"), "05550000002", "Yüzde"),
        ];

        let binding = TestDataResolver::resolve_binding_for_suite("NON LOGIN", "NON LOGIN", None, &records);
        assert_eq!(binding.status, BindingStatus::NotRequired);
        assert_eq!(binding.binding_method, "NOT_REQUIRED");
        assert_eq!(binding.profile, None);
    }
}
