# Changelog

All changes to the UAS Response Latency Index dataset are recorded here. Each release is also published as a dated file in [`data/`](data/) so that a citation always points to a fixed version.

## 1.0 (2026-12-12)

First versioned release, aligned with the revised paper *Response Latency in UAS Systems: Measuring AI Effectiveness in Civilian and Defense Contexts*.

- Replaced the ten illustrative sample incidents with the five incidents coded in the paper (Table 3): Tower 22 (Jordan, 2024), the Chula Vista drone-as-first-responder program, Gatwick Airport (2018), the New Jersey sightings (2024) and Copenhagen Airport (2025).
- Introduced A–F latency bands, set separately for defense and civilian settings (paper, Table 2).
- Defense windows: the 60-second U.S. Army drill standard (Center for Army Lessons Learned, 2026) and a 5–15 second close-range window. The close-range window is calculated as detection distance divided by drone speed; it is not a measured figure.
- Added a source-linked timeline for each incident.
- Stage-level detection, decision and execution splits are left blank where the public record does not report them.

### How to submit an incident

Use the "Submit an incident" form in the app. Submissions are checked against their sources before they are added, and accepted submissions are credited here.
