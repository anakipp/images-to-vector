# Local changes to visioncortex 0.8.10

This is visioncortex 0.8.10 from crates.io (https://github.com/visioncortex/visioncortex),
licensed MIT OR Apache-2.0 (see LICENSE-MIT and LICENSE-APACHE), with one change:

* `src/color_clusters/builder.rs`, stage 2 of colour clustering: clusters are
  kept in per-area buckets, so each pass visits only the clusters of the
  current area instead of scanning all clusters once per distinct area. The
  visiting order and results are unchanged (verified by comparing traced output
  byte-for-byte on sample photos for every preset); large, noisy photos trace
  many times faster.
