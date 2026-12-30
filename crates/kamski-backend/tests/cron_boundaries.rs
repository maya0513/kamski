use kamski_backend::CronExpr;

#[test]
fn matches_requires_minute_hour_and_day() {
    let monday_0900 = 1799053200;
    let cron = CronExpr::parse("0 9 * * 1").unwrap();
    assert!(cron.matches(monday_0900));
    assert!(!cron.matches(monday_0900 + 60));
    assert!(!cron.matches(monday_0900 + 3600));
    assert!(!cron.matches(monday_0900 + 86400));
}

#[test]
fn restricted_day_fields_match_either() {
    let monday_midnight = 1799053200 - 9 * 3600;
    let cron = CronExpr::parse("0 0 15 * 1").unwrap();
    assert!(cron.matches(monday_midnight));
    assert!(cron.matches(monday_midnight + 11 * 86400));
    assert!(!cron.matches(monday_midnight + 86400));
}

#[test]
fn next_and_previous_are_strict_at_a_firing() {
    let firing = 1799053200;
    let cron = CronExpr::parse("0 9 * * *").unwrap();
    assert_eq!(cron.next_after(firing - 30), Some(firing));
    assert_eq!(cron.next_after(firing), Some(firing + 86400));
    assert_eq!(cron.previous_before(firing), Some(firing - 86400));
    assert_eq!(cron.previous_before(firing + 30), Some(firing));
}

#[test]
fn occurrences_between_respects_cap_and_end() {
    let from = 1799053200;
    let cron = CronExpr::parse("0 * * * *").unwrap();
    assert_eq!(
        cron.occurrences_between(from, from + 10 * 3600, 2),
        [from + 3600, from + 7200]
    );
    assert_eq!(
        cron.occurrences_between(from, from + 7200, 10),
        [from + 3600, from + 7200]
    );
}

#[test]
fn out_of_range_field_values_are_declaration_errors() {
    for source in [
        "60 * * * *",
        "* 24 * * *",
        "* * 0 * *",
        "* * * 13 *",
        "* * * * 8",
    ] {
        assert!(CronExpr::parse(source).is_err(), "{source}");
    }
}

#[test]
fn calendar_dates_are_exact_across_centuries() {
    assert!(CronExpr::parse("0 0 1 1 *").unwrap().matches(0));
    let leap_day = CronExpr::parse("0 0 29 2 *").unwrap();
    assert!(leap_day.matches(951782400));
    assert_eq!(leap_day.next_after(951782400 - 86400), Some(951782400));
    assert!(CronExpr::parse("0 0 1 3 *").unwrap().matches(4107542400));
    assert!(!leap_day.matches(4107542400));
}
