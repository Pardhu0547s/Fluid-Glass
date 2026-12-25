// The look of the glass. EDGE_FEATHER and SHADOW_RADIUS are also in
// glassRenderer.js, which works out the area to draw.
#define EDGE_SMOOTHING 1.0
#define EDGE_FEATHER 0.75
#define PROFILE_N 3.6
#define IOR 2.45
#define CORNER_SMOOTHING 0.6
#define RIM_WIDTH 2.6
#define RIM_INTENSITY 0.85
#define SHEEN_INTENSITY 0.05
#define EDGE_SHADE 0.65
#define EDGE_SHADE_WIDTH 1.0
#define SHADOW_RADIUS 50.0
#define SHADOW_INTENSITY 0.07
// Where the light comes from: 230 degrees.
#define LIGHT_2D vec2(-0.6427876, -0.7660444)

uniform float resolution_x;
uniform float resolution_y;
uniform float corner_radius;
uniform float max_z;
uniform float displacement_scale;
uniform float chroma_strength;
uniform float tint_strength;
uniform float tint_r;
uniform float tint_g;
uniform float tint_b;
uniform float outline_width;
uniform float outline_r;
uniform float outline_g;
uniform float outline_b;
uniform float shadow_max_radius;
uniform float padding;
uniform float isDock;

uniform float blur_rect_x;
uniform float blur_rect_y;
uniform float blur_rect_w;
uniform float blur_rect_h;
uniform float blur_tex_w;
uniform float blur_tex_h;

#define EDGE_LENS_FALLOFF 2.2

#define EDGE_LENS_REACH 96.0

#define EDGE_LENS_BAND 24.0

uniform float brightness;
uniform float contrast;
uniform float saturation;
// 1 on glass that carries text, 0 on clear glass (dock, icons, glass digits).
uniform float carries_text;
// Appearance of text glass: 0 = dark glass under light text, 1 = light glass
// under dark text. In between while it changes.
uniform float light_scheme;

uniform float dock_x;
uniform float dock_y;
uniform float dock_w;
uniform float dock_h;

#define MAX_GLASS_REGIONS 64
uniform float multi_region_mode;
uniform float region_count;
uniform float region_x[MAX_GLASS_REGIONS];
uniform float region_y[MAX_GLASS_REGIONS];
uniform float region_w[MAX_GLASS_REGIONS];
uniform float region_h[MAX_GLASS_REGIONS];
uniform float region_base_strength[MAX_GLASS_REGIONS];
uniform float region_r[MAX_GLASS_REGIONS];

uniform float tooltip_pointer_side;
uniform float tooltip_pointer_size;
uniform float tooltip_pointer_offset;

float sdCircleRoundRect(vec2 p, vec2 b, float r) {
    vec2 d = abs(p) - b + vec2(r);
    return min(max(d.x, d.y), 0.0) + length(max(d, 0.0)) - r;
}

vec2 cornerShape(vec2 b, float r) {
    r = min(r, min(b.x, b.y));
    float k = min(1.0 + CORNER_SMOOTHING, max(min(b.x, b.y) / max(r, 1.0e-3), 1.0));
    float n = -1.0 / log2(1.0 - 0.29289322 / k);
    return vec2(r * k, n);
}

float superLength(vec2 q, float n) {
    float m = max(q.x, q.y);
    if (m <= 0.0)
        return 0.0;
    vec2 u = q / m;
    return m * pow(pow(u.x, n) + pow(u.y, n), 1.0 / n);
}

float sdRoundRect(vec2 p, vec2 b, vec2 corner) {
    float r = corner.x;
    float n = corner.y;
    vec2 d = abs(p) - b + vec2(r);
    vec2 q = max(d, 0.0);
    float len = superLength(q, n);
    if (len <= 0.0)
        return max(d.x, d.y) - r;
    vec2 g = pow(q / len, vec2(n - 1.0));
    float gradLen = mix(1.0, length(g), clamp(len / max(r, 1.0e-3), 0.0, 1.0));
    return (len - r) / max(gradLen, 0.5);
}

float regionCornerRadius(vec2 b, float fallbackR) {
    float halfMin = min(b.x, b.y);
    if (halfMin > 45.0)
        return min(fallbackR, 26.0);
    if (b.x > 105.0)
        return min(halfMin, 22.0);
    return halfMin;
}

void findActiveRegion(vec2 pixel_coord, float pad, out vec2 outLocalPos, out vec2 outBoxSize, out float outBaseStrength, out float outCornerRadius) {
    float bestD = 1.0e6;
    outLocalPos = vec2(1.0e6);
    outBoxSize = vec2(1.0);
    outBaseStrength = 0.0;
    outCornerRadius = corner_radius;

    int count = int(min(region_count, float(MAX_GLASS_REGIONS)));

    for (int i = 0; i < MAX_GLASS_REGIONS; i++) {
        if (i >= count) break;

        vec2 rPos = vec2(region_x[i], region_y[i]);
        vec2 rSize = vec2(region_w[i], region_h[i]);
        vec2 rCenter = rPos + rSize * 0.5;
        vec2 rLocal = pixel_coord - rCenter;

        vec2 actual_size = rSize - vec2(pad * 2.0);
        vec2 rBox = max(actual_size * 0.5, vec2(1.0));

        vec2 boxQ = abs(rLocal) - rBox;
        if (max(boxQ.x, boxQ.y) >= bestD)
            continue;

        float r = (region_r[i] > 0.0)
            ? min(region_r[i], min(rBox.x, rBox.y))
            : regionCornerRadius(rBox, corner_radius);
        float d = sdCircleRoundRect(rLocal, rBox, r);
        if (d < bestD) {
            bestD = d;
            outLocalPos = rLocal;
            outBoxSize = rBox;
            outBaseStrength = region_base_strength[i];
            outCornerRadius = r;
        }
    }
}

float sminPoly(float a, float b, float k) {
    float h = max(k - abs(a - b), 0.0) / max(k, 1.0e-5);
    return min(a, b) - h * h * k * 0.25;
}

float sdTriangleIsosceles(vec2 p, vec2 q) {
    p.x = abs(p.x);
    vec2 a = p - q * clamp(dot(p, q) / max(dot(q, q), 1.0e-5), 0.0, 1.0);
    vec2 b = p - q * vec2(clamp(p.x / max(q.x, 1.0e-5), 0.0, 1.0), 1.0);
    float s = -sign(q.y);
    vec2 d = min(vec2(dot(a, a), s * (p.x * q.y - p.y * q.x)),
                 vec2(dot(b, b), s * (p.y - q.y)));
    return -sqrt(d.x) * sign(d.y);
}

float sdTooltipBubble(vec2 p, vec2 b) {
    vec2 pc;
    vec2 bc;
    if (tooltip_pointer_side < 1.5) {
        pc = p;
        bc = b;
    } else if (tooltip_pointer_side < 2.5) {
        pc = vec2(p.x, -p.y);
        bc = b;
    } else if (tooltip_pointer_side < 3.5) {
        pc = vec2(p.y, -p.x);
        bc = vec2(b.y, b.x);
    } else {
        pc = vec2(p.y, p.x);
        bc = vec2(b.y, b.x);
    }

    float pt = clamp(tooltip_pointer_size, 0.0, max(bc.y - 2.0, 0.0));
    vec2 cBox = vec2(bc.x, max(bc.y - 0.5 * pt, 1.0));
    vec2 cCorner = cornerShape(cBox, corner_radius);
    float dCap = sdRoundRect(vec2(pc.x, pc.y + 0.5 * pt), cBox, cCorner);
    if (pt <= 0.1)
        return dCap;

    float rTip = clamp(pt * 0.24, 1.0, 2.5);
    float overlap = max(3.5, min(cBox.x * 0.25, 5.5));
    float halfW = min(max(pt * 1.15, 7.0), max(cBox.x * 0.48, 4.0));
    float hTri = pt + overlap - rTip;
    float apexY = bc.y - rTip;
    float maxOff = max(cBox.x - halfW - rTip - 2.0, 0.0);
    float safeOff = clamp(tooltip_pointer_offset, -maxOff, maxOff);
    vec2 tp = vec2(pc.x - safeOff, apexY - pc.y);
    float dTri = sdTriangleIsosceles(tp, vec2(halfW, hTri)) - rTip;

    float fillet = clamp(pt * 0.62, 2.5, pt * 0.78);
    return sminPoly(dCap, dTri, fillet);
}

float sdSurface(vec2 p, vec2 b, vec2 corner) {
    if (tooltip_pointer_side > 0.5 && multi_region_mode < 0.5)
        return sdTooltipBubble(p, b);
    return sdRoundRect(p, b, corner);
}

// Height of the glass where the distance to its edge is `d` (negative inside).
float heightAt(float d, float band, float zScale) {
    if (d > EDGE_SMOOTHING)
        return 0.0;
    float t = clamp(-d / band, 0.0, 1.0);
    float h = pow(max(1.0 - pow(1.0 - t, PROFILE_N), 0.0), 1.0 / PROFILE_N);
    return h * zScale * (1.0 - smoothstep(-EDGE_SMOOTHING, EDGE_SMOOTHING, d));
}

float lensBandFor(float halfMin) {
    return max(min(EDGE_LENS_BAND, halfMin * 0.45), 1.0);
}

float lensScaleFor(float band) {
    return band / max(EDGE_LENS_BAND, 1.0);
}

float gradientStep(vec2 resolution) {
    float minRes = max(min(resolution.x, resolution.y), 1.0);
    return clamp(minRes / 560.0, 0.45, 1.20);
}

vec2 sdRoundRectDir(vec2 p, vec2 b, vec2 corner) {
    vec2 q = abs(p) - b + vec2(corner.x);
    if (max(q.x, q.y) < 0.0) {
        return (q.x > q.y) ? vec2(sign(p.x), 0.0) : vec2(0.0, sign(p.y));
    }
    vec2 u = max(q, 0.0) / max(max(q.x, q.y), 1.0e-6);
    return sign(p) * normalize(pow(u, vec2(corner.y - 1.0)) + vec2(1e-6));
}

// Which way is out, at a point `d` px from the edge.
vec2 surfaceDir(vec2 p, vec2 b, vec2 corner, float d) {
    if (tooltip_pointer_side > 0.5 && multi_region_mode < 0.5) {
        vec2 g = vec2(sdTooltipBubble(p + vec2(0.5, 0.0), b), sdTooltipBubble(p + vec2(0.0, 0.5), b)) - d;
        float len = length(g);
        return len > 1.0e-5 ? g / len : vec2(0.0, 1.0);
    }
    return sdRoundRectDir(p, b, corner);
}

// Along `surfaceDir` the distance grows by one per pixel, so the slope needs
// no further distances.
vec2 heightGradient(vec2 dir, float d, float band, float zScale, vec2 resolution) {
    float e = gradientStep(resolution);
    return dir * ((heightAt(d + e, band, zScale) - heightAt(d - e, band, zScale)) / (2.0 * e));
}

vec3 getNormal(vec2 gradH) {
    return normalize(vec3(-gradH.x, -gradH.y, 1.0));
}

vec2 getDisplacement(float d, vec3 normal, vec2 resolution) {
    if (d > 0.0)
        return vec2(0.0);

    vec3 viewDir = vec3(0.0, 0.0, -1.0);
    vec3 refractedRay = refract(viewDir, normal, 1.0 / IOR);

    if (length(refractedRay) < 0.0001)
        return vec2(0.0);

    float minRes = max(min(resolution.x, resolution.y), 1.0);

    float safe_z = max(-refractedRay.z, 0.15);

    vec2 displacement = (refractedRay.xy / safe_z) *
                        (displacement_scale / max(resolution, vec2(1.0)));

    float max_disp_px = 0.30 * minRes;
    vec2 dispPx = displacement * resolution;
    float dispLenPx = length(dispPx);
    if (dispLenPx > max_disp_px) {
        displacement *= max_disp_px / dispLenPx;
    }

    return displacement;
}

vec2 stabilizedUV(vec2 candidate, vec2 fallback) {
    vec2 clamped = clamp(candidate, vec2(0.001), vec2(0.999));
    float edgeDist = min(min(candidate.x, candidate.y), min(1.0 - candidate.x, 1.0 - candidate.y));
    float keep = smoothstep(-0.04, 0.03, edgeDist);
    return mix(fallback, clamped, keep);
}

vec2 blurUV(vec2 fullUV, vec2 resolution) {
    vec2 uv;
    vec2 size;
    if (blur_rect_w < 1.0 || blur_rect_h < 1.0) {
        vec2 mFull = vec2(1.2) / max(resolution, vec2(1.0));
        uv = clamp(fullUV, mFull, vec2(1.0) - mFull);
        size = max(resolution, vec2(1.0));
    } else {
        size = vec2(blur_rect_w, blur_rect_h);
        vec2 m = vec2(1.2) / size;
        uv = clamp((fullUV * resolution - vec2(blur_rect_x, blur_rect_y)) / size,
                   m, vec2(1.0) - m);
    }

    vec2 texSize = vec2(blur_tex_w, blur_tex_h);
    if (texSize.x >= 2.0 && texSize.y >= 2.0 &&
        min(size.x / texSize.x, size.y / texSize.y) > 1.05) {
        vec2 t = uv * texSize - 0.5;
        vec2 f = fract(t);
        f = f * f * (3.0 - 2.0 * f);
        uv = (floor(t) + 0.5 + f) / texSize;
    }
    return uv;
}

vec3 backdropAt(vec2 uv, vec2 resolution) {
    return texture2D(cogl_sampler0, blurUV(uv, resolution)).rgb;
}

// The backdrop as bent by the glass, averaged along the bend (`ext`) where
// that squeezes many pixels into one, and split into its colors by `chroma`.
// Green, which the eye sees best, gets the most samples.
vec3 sampleBackdrop(vec2 uv, vec2 ext, vec2 chroma, vec2 texel, vec2 resolution) {
    vec3 a = backdropAt(uv + ext * 0.75 + vec2(0.375, -0.125) * texel, resolution);
    vec3 b = backdropAt(uv + ext * 0.25 + vec2(0.125, 0.375) * texel, resolution);
    vec3 c = backdropAt(uv - ext * 0.25 + vec2(-0.375, 0.125) * texel, resolution);
    vec3 d = backdropAt(uv - ext * 0.75 + vec2(-0.125, -0.375) * texel, resolution);
    vec3 middle = (a + b + c + d) * 0.25;
    if (dot(chroma * resolution, chroma * resolution) <= 1.0e-4)
        return middle;
    vec2 near = ext * 0.5;
    vec2 redUV = stabilizedUV(uv - chroma, uv);
    vec2 blueUV = stabilizedUV(uv + chroma, uv);
    float red = backdropAt(redUV + near, resolution).r + backdropAt(redUV, resolution).r + backdropAt(redUV - near, resolution).r;
    float blue = backdropAt(blueUV + near, resolution).b + backdropAt(blueUV, resolution).b + backdropAt(blueUV - near, resolution).b;
    return vec3(red / 3.0, middle.g, blue / 3.0);
}

float ditherLSB(vec2 p) {
    return (fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
}

float erfcPositive(float x) {
    float p = 1.0 + x * (0.278393 + x * (0.230389 + x * (0.000972 + x * 0.078108)));
    float p2 = p * p;
    return 1.0 / (p2 * p2);
}

#define HIGHLIGHT_CHROMA_GAIN 1.25

vec3 toOklab(vec3 c) {
    vec3 lin = pow(max(c, 0.0), vec3(2.2));
    vec3 lms = vec3(
        dot(lin, vec3(0.4122214708, 0.5363325363, 0.0514459929)),
        dot(lin, vec3(0.2119034982, 0.6806995451, 0.1073969566)),
        dot(lin, vec3(0.0883024619, 0.2817188376, 0.6299787005)));
    lms = pow(max(lms, 0.0), vec3(1.0 / 3.0));
    return vec3(
        dot(lms, vec3(0.2104542553, 0.7936177850, -0.0040720468)),
        dot(lms, vec3(1.9779984951, -2.4285922050, 0.4505937099)),
        dot(lms, vec3(0.0259040371, 0.7827717662, -0.8086757660)));
}

vec3 oklabToLinear(vec3 lab) {
    vec3 lms = vec3(
        dot(lab, vec3(1.0, 0.3963377774, 0.2158037573)),
        dot(lab, vec3(1.0, -0.1055613458, -0.0638541728)),
        dot(lab, vec3(1.0, -0.0894841775, -1.2914855480)));
    lms = lms * lms * lms;
    return vec3(
        dot(lms, vec3(4.0767416621, -3.3077115913, 0.2309699292)),
        dot(lms, vec3(-1.2684380046, 2.6097574011, -0.3413193965)),
        dot(lms, vec3(-0.0041960863, -0.7034186147, 1.7076147010)));
}

float gamutRoom(float from, float delta) {
    if (delta > 1.0e-6)
        return (1.0 - from) / delta;
    if (delta < -1.0e-6)
        return -from / delta;
    return 1.0;
}

vec3 backdropHighlight(vec3 base, vec3 lit, float light) {
    vec3 litLab = toOklab(lit);
    vec2 baseChroma = toOklab(base).yz * HIGHLIGHT_CHROMA_GAIN;
    litLab.yz = mix(litLab.yz, baseChroma, clamp(light * 4.0, 0.0, 1.0));

    vec3 from = pow(max(lit, 0.0), vec3(2.2));
    vec3 delta = oklabToLinear(litLab) - from;
    float t = min(min(gamutRoom(from.r, delta.r), gamutRoom(from.g, delta.g)),
                  min(gamutRoom(from.b, delta.b), 1.0));
    return pow(clamp(from + delta * max(t, 0.0), 0.0, 1.0), vec3(1.0 / 2.2));
}

vec3 applySCB(vec3 color, float b, float c, float s) {
    color *= b;

    color = mix(vec3(0.5), color, c);

    float luma = dot(color, vec3(0.299, 0.587, 0.114));
    color = mix(vec3(luma), color, s);

    return max(color, 0.0);
}

// Text glass keeps what shows through it on one side of the text's brightness,
// so text has at least 4.5:1 contrast on any backdrop. Everything up to the
// knee is left alone; past it, brightness eases towards the limit and never
// crosses it. The limits are for #f5f5f7 and #1d1d1f text (luminance.js)
// and leave room for a row's hover highlight.
#define SCHEME_KNEE 0.26
#define DARK_SCHEME_LIMIT 0.38
#define LIGHT_SCHEME_LIMIT 0.42

float easeToLimit(float x, float limit) {
    float range = limit - SCHEME_KNEE;
    return x <= SCHEME_KNEE ? x : SCHEME_KNEE + range * (1.0 - exp(-(x - SCHEME_KNEE) / range));
}

vec3 darkScheme(vec3 color) {
    // Root of the weighted squares: close to the square root of the linear
    // luminance, so saturated colors are not underestimated.
    float level = sqrt(dot(color * color, vec3(0.2126, 0.7152, 0.0722)));
    return color * (easeToLimit(level, DARK_SCHEME_LIMIT) / max(level, 0.001));
}

vec3 lightScheme(vec3 color) {
    float darkness = 1.0 - dot(color, vec3(0.2126, 0.7152, 0.0722));
    float keep = easeToLimit(darkness, LIGHT_SCHEME_LIMIT) / max(darkness, 0.001);
    return vec3(1.0) - (vec3(1.0) - color) * keep;
}

void main() {
    vec2 resolution = vec2(resolution_x, resolution_y);
    vec2 uv = cogl_tex_coord_in[0].st;
    vec2 pixel_coord = uv * resolution;
    bool regions = multi_region_mode > 0.5;

    vec2 local_pos;
    vec2 box_size;
    float regionStrength = 0.0;
    float cornerRadius = corner_radius;
    if (regions) {
        findActiveRegion(pixel_coord, padding, local_pos, box_size, regionStrength, cornerRadius);
    } else {
        local_pos = pixel_coord - vec2(dock_x + dock_w * 0.5, dock_y + dock_h * 0.5);
        float inset = padding + (isDock > 0.5 ? EDGE_FEATHER : 0.0);
        box_size = max(vec2(dock_w, dock_h) * 0.5 - vec2(inset), vec2(1.0));
    }

    vec2 corner = cornerShape(box_size, cornerRadius);
    float d = sdSurface(local_pos, box_size, corner);
    float shadowReach = regions ? 0.0 : min(SHADOW_RADIUS, max(shadow_max_radius, 5.0));
    if (d >= max(shadowReach, EDGE_FEATHER)) {
        cogl_color_out = vec4(0.0);
        return;
    }

    float outside = smoothstep(-EDGE_FEATHER, EDGE_FEATHER, d);
    float inside = 1.0 - outside;

    float shadow = 0.0;
    if (!regions && outside > 0.0) {
        // A little wider and darker on the side away from the light.
        float away = 0.85 + 0.15 * max(dot(normalize(local_pos + vec2(1.0e-4)), vec2(-LIGHT_2D.x, LIGHT_2D.y)), 0.0);
        float t = clamp(d / max(min(SHADOW_RADIUS * away, shadowReach), 0.001), 0.0, 1.0);
        float falloff = 0.18 * erfcPositive(t * 2.619) + 1.17 * erfcPositive(t * 0.895);
        float window = 1.0 - t * t;
        shadow = clamp(falloff * window * window * window * outside * SHADOW_INTENSITY * away, 0.0, 1.0);
        if (shadow > 0.0)
            shadow = max(shadow + ditherLSB(pixel_coord + vec2(37.0, 17.0)), 0.0);
    }
    vec3 shadowColor = vec3(0.03, 0.04, 0.08);
    if (inside <= 0.0) {
        cogl_color_out = vec4(max(shadowColor + ditherLSB(pixel_coord), 0.0) * shadow, shadow) * cogl_color_in;
        return;
    }

    float halfMin = min(box_size.x, box_size.y);
    if (tooltip_pointer_side > 0.5 && !regions) {
        float pt = clamp(tooltip_pointer_size, 0.0, 24.0);
        halfMin = (tooltip_pointer_side < 2.5)
            ? min(box_size.x, max(box_size.y - 0.5 * pt, 1.0))
            : min(max(box_size.x - 0.5 * pt, 1.0), box_size.y);
    }
    float lensBand = lensBandFor(halfMin);
    float lensScale = lensScaleFor(lensBand);

    vec3 normal = vec3(0.0, 0.0, 1.0);
    vec3 refracted;
    // Away from its edge the glass is flat: one sample is enough.
    if (-d >= max(lensBand + gradientStep(resolution) + EDGE_SMOOTHING, outline_width + 1.0)) {
        refracted = backdropAt(stabilizedUV(uv, uv), resolution);
    } else {
        vec2 dir = surfaceDir(local_pos, box_size, corner, d);
        normal = getNormal(heightGradient(dir, d, lensBand, max_z * lensScale, resolution));

        float edgeT = clamp(1.0 - max(-d, 0.0) / lensBand, 0.0, 1.0);
        vec2 bend = getDisplacement(d, normal, resolution) * resolution * pow(edgeT, EDGE_LENS_FALLOFF) * lensScale;
        float bendPx = length(bend);
        vec2 bendDir = bend / max(bendPx, 1.0e-4);
        bendPx = min(bendPx, EDGE_LENS_REACH);
        vec2 shift = bendDir * bendPx / resolution;

        float squeeze = 2.0 * bendPx * (EDGE_LENS_FALLOFF * pow(edgeT, EDGE_LENS_FALLOFF - 1.0) + 1.0) / lensBand;
        vec2 ext = squeeze > 2.0 ? bendDir * (min(squeeze, 64.0) * 0.5) / resolution : vec2(0.0);
        vec2 texel = vec2(mix(2.5, 0.75, smoothstep(0.0, EDGE_FEATHER * 4.0, -d))) / resolution;
        refracted = sampleBackdrop(stabilizedUV(uv + shift, uv), ext, shift * clamp(chroma_strength, 0.0, 1.0), texel, resolution);
    }

    vec3 color = applySCB(refracted, brightness, contrast, saturation);
    color = mix(color, vec3(1.0), regionStrength);
    color = mix(color, vec3(tint_r, tint_g, tint_b), tint_strength);
    if (carries_text > 0.5)
        color = mix(darkScheme(color), lightScheme(color), light_scheme);

    // The edge: a dark line, except where the light falls on it.
    vec3 lightDir = normalize(vec3(LIGHT_2D, 0.38));
    float lightMask = pow(abs(dot(normal, lightDir)), 1.7);
    color *= 1.0 - (1.0 - smoothstep(0.0, EDGE_SHADE_WIDTH, -d)) * EDGE_SHADE * (1.0 - lightMask);

    float edgeBand = 1.0 - smoothstep(0.0, RIM_WIDTH, abs(d));
    float tilt = 1.0 - max(normal.z, 0.0);
    float rim = mix(pow(edgeBand, 0.85), tilt * tilt * tilt, 0.55) * edgeBand * lightMask * RIM_INTENSITY;
    float sheen = pow(max(dot(normal, lightDir), 0.0), 1.65) * mix(1.0, 0.55, edgeBand) * SHEEN_INTENSITY;
    float light = rim + sheen + edgeBand * 0.008;

    vec3 lit = min(color + light - color * light, vec3(1.0));
    if (edgeBand > 0.0)
        lit = backdropHighlight(color, lit, light);

    if (outline_width > 0.0 && !regions)
        lit = mix(lit, vec3(outline_r, outline_g, outline_b), smoothstep(-outline_width - 0.5, -outline_width + 0.5, d));

    float shadowPart = shadow * outside;
    float alpha = inside + shadowPart;
    vec3 rgb = max(lit * inside + shadowColor * shadowPart + ditherLSB(pixel_coord) * alpha, 0.0);
    cogl_color_out = vec4(rgb, alpha) * cogl_color_in;
}
