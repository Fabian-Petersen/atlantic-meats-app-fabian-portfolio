// utils/compressToWebp.ts
import imageCompression from "browser-image-compression";

const ORIGINAL_IMAGE_FALLBACK_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/bmp",
]);

export async function compressImagesToWebpv1(files: File[]) {
  // A worker duplicates part of the image-processing memory footprint. That is
  // useful on desktop, but can exhaust the much smaller browser memory budget
  // on phones even when only one high-resolution camera image is selected.
  const useWebWorker =
    typeof window !== "undefined" &&
    !window.matchMedia("(pointer: coarse)").matches;

  const baseOptions = {
    maxSizeMB: 0.5, // target size per image
    maxWidthOrHeight: 1920, // prevent huge images
    useWebWorker,
    initialQuality: 0.8,
  };

  const compressedFiles: File[] = [];

  // Process one image at a time to keep peak memory usage low on mobile devices.
  for (const file of files) {
    try {
      const compressed = await imageCompression(file, {
        ...baseOptions,
        fileType: "image/webp",
      });
      compressedFiles.push(
        new File([compressed], file.name.replace(/\.\w+$/, ".webp"), {
          type: "image/webp",
        }),
      );
    } catch (error) {
      if (ORIGINAL_IMAGE_FALLBACK_TYPES.has(file.type)) {
        console.warn(
          `[image-compression] WebP conversion failed for ${file.name}; trying JPEG compression instead.`,
          error,
        );

        try {
          const jpeg = await imageCompression(file, {
            ...baseOptions,
            fileType: "image/jpeg",
          });
          const normalizedJpeg = new File(
            [jpeg],
            file.name.replace(/\.\w+$/, ".jpg"),
            { type: "image/jpeg" },
          );

          // Some mobile screenshots fail direct WebP conversion. Normalizing
          // them to JPEG first gives the encoder a simpler input while still
          // keeping the API and presigned S3 upload on the working WebP path.
          const normalizedWebp = await imageCompression(normalizedJpeg, {
            ...baseOptions,
            fileType: "image/webp",
          });
          compressedFiles.push(
            new File(
              [normalizedWebp],
              file.name.replace(/\.\w+$/, ".webp"),
              { type: "image/webp" },
            ),
          );
          continue;
        } catch (jpegError) {
          console.error(
            `[image-compression] Screenshot normalization failed for ${file.name}.`,
            jpegError,
          );
          console.warn(
            `[image-compression] Uploading the supported original image ${file.name} instead.`,
          );

          try {
            // Copy the bytes into a new in-memory File before the API request.
            // Some mobile pickers return a temporary File handle that fails in
            // FileReader and later fails again when fetch tries to upload it.
            const originalBytes = await file.arrayBuffer();
            compressedFiles.push(
              new File([originalBytes], file.name, {
                type: file.type,
                lastModified: file.lastModified,
              }),
            );
            continue;
          } catch (originalReadError) {
            const detail =
              originalReadError instanceof Error
                ? originalReadError.message
                : String(originalReadError);
            throw new Error(
              `The browser could not read ${file.name} for upload: ${detail}`,
            );
          }
        }
      }

      throw error;
    }
  }

  return compressedFiles;
}
