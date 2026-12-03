//! Minimal WebAssembly bindings around VTracer (visioncortex).
//!
//! No wasm-bindgen: the module exports plain functions and the JavaScript side
//! copies data in and out of linear memory. This keeps the build to a single
//! `cargo build --target wasm32-unknown-unknown` with no extra tooling.
//!
//! Output is a flat `f32` buffer describing the traced shapes, with absolute
//! pixel coordinates:
//!
//! ```text
//! [width, height, shape_count,
//!   (r, g, b, subpath_count,
//!     (kind, point_count, x0, y0, x1, y1, ...)*  // kind: 0 = polygon, 1 = cubic spline
//!   )*
//! ]
//! ```
//!
//! For splines the points are `1 + 3n`: a start point followed by
//! (control1, control2, end) triples. Polygons are closed implicitly.

use visioncortex::color_clusters::{KeyingAction, Runner, RunnerConfig, HIERARCHICAL_MAX};
use visioncortex::{Color, ColorImage, CompoundPath, CompoundPathElement, PathI32, PathSimplifyMode, PointI32};

static mut RESULT: Vec<f32> = Vec::new();
static mut ERROR: Vec<u8> = Vec::new();

/// Allocate `len` bytes in wasm memory for the caller to fill.
#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut buf: Vec<u8> = Vec::with_capacity(len);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// Free a buffer returned by [`alloc`].
#[no_mangle]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(ptr, 0, len));
}

#[no_mangle]
pub extern "C" fn result_ptr() -> *const f32 {
    unsafe { (*std::ptr::addr_of!(RESULT)).as_ptr() }
}

#[no_mangle]
pub extern "C" fn result_len() -> usize {
    unsafe { (*std::ptr::addr_of!(RESULT)).len() }
}

#[no_mangle]
pub extern "C" fn error_ptr() -> *const u8 {
    unsafe { (*std::ptr::addr_of!(ERROR)).as_ptr() }
}

#[no_mangle]
pub extern "C" fn error_len() -> usize {
    unsafe { (*std::ptr::addr_of!(ERROR)).len() }
}

/// Release the last result to give memory back.
#[no_mangle]
pub extern "C" fn clear_result() {
    unsafe {
        *std::ptr::addr_of_mut!(RESULT) = Vec::new();
        *std::ptr::addr_of_mut!(ERROR) = Vec::new();
    }
}

/// Trace an RGBA image (taking ownership of the `width * height * 4` byte
/// buffer at `pixels`, which must come from [`alloc`]).
///
/// * `binary` – 1 for black & white tracing (pixels with red < 128 are ink).
/// * `cutout` – 1 for cut-out layering, 0 for stacked shapes.
/// * `mode` – 0 = pixel (no simplification), 1 = polygon, 2 = spline.
/// * angles are in degrees.
///
/// Returns 0 on success, 1 on error (see [`error_ptr`]).
#[no_mangle]
pub unsafe extern "C" fn trace(
    pixels: *mut u8,
    width: usize,
    height: usize,
    binary: u32,
    cutout: u32,
    filter_speckle: u32,
    color_precision: i32,
    layer_difference: i32,
    mode: u32,
    corner_threshold: f64,
    length_threshold: f64,
    max_iterations: u32,
    splice_threshold: f64,
) -> u32 {
    clear_result();
    let len = width * height * 4;
    let data = Vec::from_raw_parts(pixels, len, len);
    let img = ColorImage {
        pixels: data,
        width,
        height,
    };

    let params = Params {
        speckle_area: (filter_speckle as usize) * (filter_speckle as usize),
        color_precision_loss: 8 - color_precision.clamp(1, 8),
        layer_difference: layer_difference.max(0),
        cutout: cutout == 1,
        mode: match mode {
            0 => PathSimplifyMode::None,
            1 => PathSimplifyMode::Polygon,
            _ => PathSimplifyMode::Spline,
        },
        corner_threshold: corner_threshold.to_radians(),
        length_threshold,
        max_iterations: max_iterations as usize,
        splice_threshold: splice_threshold.to_radians(),
    };

    let shapes = if binary == 1 {
        trace_binary(img, &params)
    } else {
        trace_color(img, &params)
    };

    match shapes {
        Ok(shapes) => {
            *std::ptr::addr_of_mut!(RESULT) = encode(width, height, &shapes);
            0
        }
        Err(msg) => {
            *std::ptr::addr_of_mut!(ERROR) = msg.into_bytes();
            1
        }
    }
}

struct Params {
    speckle_area: usize,
    color_precision_loss: i32,
    layer_difference: i32,
    cutout: bool,
    mode: PathSimplifyMode,
    corner_threshold: f64,
    length_threshold: f64,
    max_iterations: usize,
    splice_threshold: f64,
}

/// Find a colour not present in the image, used to mark transparent pixels.
fn find_unused_color(img: &ColorImage) -> Option<Color> {
    let candidates = [
        Color::new(255, 0, 254),
        Color::new(1, 255, 2),
        Color::new(2, 1, 255),
        Color::new(253, 254, 1),
    ];
    let mut seen = candidates.map(|_| false);
    for px in img.pixels.chunks_exact(4) {
        for (i, c) in candidates.iter().enumerate() {
            if px[0] == c.r && px[1] == c.g && px[2] == c.b {
                seen[i] = true;
            }
        }
    }
    candidates
        .iter()
        .zip(seen.iter())
        .find(|(_, s)| !**s)
        .map(|(c, _)| *c)
        .or_else(|| {
            // Fall back to a brute-force search of the colour space.
            let mut used = vec![false; 1 << 15];
            for px in img.pixels.chunks_exact(4) {
                let k = ((px[0] as usize >> 3) << 10) | ((px[1] as usize >> 3) << 5) | (px[2] as usize >> 3);
                used[k] = true;
            }
            used.iter().position(|u| !u).map(|k| {
                Color::new(((k >> 10) << 3) as u8 | 4, (((k >> 5) & 31) << 3) as u8 | 4, ((k & 31) << 3) as u8 | 4)
            })
        })
}

/// Colour tracing, following VTracer's own converter but keying out *any*
/// transparent pixels (VTracer only keys when a lot of the image is transparent).
fn trace_color(mut img: ColorImage, p: &Params) -> Result<Vec<(Color, CompoundPath)>, String> {
    let width = img.width;
    let height = img.height;

    let has_transparency = img.pixels.chunks_exact(4).any(|px| px[3] < 128);
    let key_color = if has_transparency {
        let key = find_unused_color(&img).ok_or("could not key transparent pixels")?;
        for px in img.pixels.chunks_exact_mut(4) {
            if px[3] < 128 {
                px[0] = key.r;
                px[1] = key.g;
                px[2] = key.b;
            }
            px[3] = 255;
        }
        key
    } else {
        // All zeroes means "no keying" to visioncortex.
        Color::default()
    };

    let runner = Runner::new(
        RunnerConfig {
            diagonal: p.layer_difference == 0,
            hierarchical: HIERARCHICAL_MAX,
            batch_size: 25600,
            good_min_area: p.speckle_area,
            good_max_area: width * height,
            is_same_color_a: p.color_precision_loss,
            is_same_color_b: 1,
            deepen_diff: p.layer_difference,
            hollow_neighbours: 1,
            key_color,
            keying_action: if p.cutout { KeyingAction::Keep } else { KeyingAction::Discard },
        },
        img,
    );
    let mut clusters = runner.run();

    if p.cutout {
        let view = clusters.view();
        let image = view.to_color_image();
        let runner = Runner::new(
            RunnerConfig {
                diagonal: false,
                hierarchical: 64,
                batch_size: 25600,
                good_min_area: 0,
                good_max_area: image.width * image.height,
                is_same_color_a: 0,
                is_same_color_b: 1,
                deepen_diff: 0,
                hollow_neighbours: 0,
                key_color,
                keying_action: KeyingAction::Discard,
            },
            image,
        );
        clusters = runner.run();
    }

    let view = clusters.view();
    let mut out: Vec<(Color, CompoundPath)> = Vec::new();
    for &index in view.clusters_output.iter().rev() {
        let cluster = view.get_cluster(index);
        let path = cluster.to_compound_path(
            &view,
            false,
            p.mode,
            p.corner_threshold,
            p.length_threshold,
            p.max_iterations,
            p.splice_threshold,
        );
        out.push((cluster.residue_color(), path));
    }

    // The bottom shape is the image background, but curve fitting rounds off
    // its corners, which leaves gaps at the image corners. For opaque images in
    // stacked mode, put a full-size rectangle in the background colour first.
    if !has_transparency && !p.cutout && !out.is_empty() {
        let mut rect = PathI32::new();
        for (x, y) in [(0, 0), (width as i32, 0), (width as i32, height as i32), (0, height as i32)] {
            rect.add(PointI32::new(x, y));
        }
        let mut cp = CompoundPath::new();
        cp.add_path_i32(rect);
        let color = out[0].0;
        out.insert(0, (color, cp));
    }
    Ok(out)
}

fn trace_binary(img: ColorImage, p: &Params) -> Result<Vec<(Color, CompoundPath)>, String> {
    let bin = img.to_binary_image(|c| c.r < 128);
    let clusters = bin.to_clusters(false);
    let mut out = Vec::new();
    for i in 0..clusters.len() {
        let cluster = clusters.get_cluster(i);
        if cluster.size() >= p.speckle_area {
            let path = cluster.to_compound_path(
                p.mode,
                p.corner_threshold,
                p.length_threshold,
                p.max_iterations,
                p.splice_threshold,
            );
            out.push((Color::new(0, 0, 0), path));
        }
    }
    Ok(out)
}

fn encode(width: usize, height: usize, shapes: &[(Color, CompoundPath)]) -> Vec<f32> {
    let mut v: Vec<f32> = Vec::with_capacity(3 + shapes.len() * 16);
    v.push(width as f32);
    v.push(height as f32);
    v.push(0.0);
    let mut count = 0usize;
    for (color, path) in shapes {
        if path.paths.is_empty() {
            continue;
        }
        count += 1;
        v.push(color.r as f32);
        v.push(color.g as f32);
        v.push(color.b as f32);
        v.push(path.paths.len() as f32);
        for el in &path.paths {
            match el {
                CompoundPathElement::PathI32(pth) => {
                    v.push(0.0);
                    v.push(pth.path.len() as f32);
                    for pt in &pth.path {
                        v.push(pt.x as f32);
                        v.push(pt.y as f32);
                    }
                }
                CompoundPathElement::PathF64(pth) => {
                    v.push(0.0);
                    v.push(pth.path.len() as f32);
                    for pt in &pth.path {
                        v.push(pt.x as f32);
                        v.push(pt.y as f32);
                    }
                }
                CompoundPathElement::Spline(sp) => {
                    v.push(1.0);
                    v.push(sp.points.len() as f32);
                    for pt in &sp.points {
                        v.push(pt.x as f32);
                        v.push(pt.y as f32);
                    }
                }
            }
        }
    }
    v[2] = count as f32;
    v
}
