use opencv::{
    core::{self, Point, Point2f, Scalar, Size, Vector},
    highgui,
    imgcodecs::{imread, imwrite, IMREAD_COLOR},
    imgproc,
    prelude::*,
    Error,
};
use std::sync::{Arc, Mutex};
use std::io;
use std::path::Path;
use std::fs;

lazy_static::lazy_static! {
    pub static ref POINTS: Arc<Mutex<Vec<Point>>> = Arc::new(Mutex::new(Vec::new()));
}

pub fn click_event(
    event: i32,
    x: i32,
    y: i32,
    _flags: i32,
    image: &mut Mat,
) {
    const EVENT_LBUTTONDOWN: i32 = highgui::EVENT_LBUTTONDOWN;

    if event == EVENT_LBUTTONDOWN {
        let mut points = POINTS.lock().unwrap();
        let point = Point::new(x, y);
        points.push(point);

        // Draw point on the image
        let _ = imgproc::circle(image, point, 5, Scalar::new(0.0, 255.0, 0.0, 0.0), -1, imgproc::LINE_AA, 0);

        if points.len() >= 2 {
            for i in 0..(points.len() - 1) {
                let _ = imgproc::line(
                    image,
                    points[i],
                    points[i + 1],
                    Scalar::new(0.0, 255.0, 0.0, 0.0),
                    2,
                    imgproc::LINE_AA,
                    0,
                );
            }
            if points.len() == 4 {
                let _ = imgproc::line(
                    image,
                    points[3],
                    points[0],
                    Scalar::new(0.0, 255.0, 0.0, 0.0),
                    2,
                    imgproc::LINE_AA,
                    0,
                );
            }
        }

        // Update the display
        highgui::imshow("Select Document Corners", &*image).unwrap(); // Dereference the MutexGuard
    }
}

pub fn process_document(image: &Mat, points: &Vec<Point>) -> Result<Mat, Error> {
    if points.len() != 4 {
        return Err(Error::new(core::StsAssert, "Exactly 4 points are required."));
    }

    // Convert points to Point2f
    let src_points: Vector<Point2f> = points
        .iter()
        .map(|&point| Point2f::new(point.x as f32, point.y as f32))
        .collect();

    // Compute aspect ratio of the warped area
    let width_top = (((points[1].x - points[0].x).pow(2) + (points[1].y - points[0].y).pow(2)) as f64).sqrt();
    let width_bottom = (((points[2].x - points[3].x).pow(2) + (points[2].y - points[3].y).pow(2)) as f64).sqrt();
    let height_left = (((points[3].x - points[0].x).pow(2) + (points[3].y - points[0].y).pow(2)) as f64).sqrt();
    let height_right = (((points[2].x - points[1].x).pow(2) + (points[2].y - points[1].y).pow(2)) as f64).sqrt();


    let max_width = width_top.max(width_bottom) as i32;
    let max_height = height_left.max(height_right) as i32;

    // Set the destination points based on the computed dimensions
    let dst_points: Vector<Point2f> = Vector::from_iter([
        Point2f::new(0.0, 0.0),
        Point2f::new(max_width as f32, 0.0),
        Point2f::new(max_width as f32, max_height as f32),
        Point2f::new(0.0, max_height as f32),
    ]);

    // Get perspective transform
    let matrix = imgproc::get_perspective_transform(&src_points, &dst_points, 0)?;

    let mut warped = Mat::default();
    // Warp perspective using computed dimensions
    imgproc::warp_perspective(
        &image,
        &mut warped,
        &matrix,
        Size::new(max_width, max_height),
        imgproc::INTER_LINEAR,
        core::BORDER_CONSTANT,
        Scalar::all(0.0),
    )?;

    // Convert to grayscale
    let mut gray = Mat::default();
    imgproc::cvt_color(&warped, &mut gray, imgproc::COLOR_BGR2GRAY, 0)?;

    // Apply adaptive thresholding
    let mut binary = Mat::default();
    imgproc::adaptive_threshold(
        &gray,
        &mut binary,
        255.0,
        imgproc::ADAPTIVE_THRESH_GAUSSIAN_C,
        imgproc::THRESH_BINARY,
        15,
        10.0,
    )?;

    Ok(binary)
}