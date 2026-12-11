import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { G, Path } from 'react-native-svg';

/**
 * Ultra-subtle cartographic topographic contour lines rendered behind screens
 * on the warm ivory canvas. Uses thin hairline strokes in warm sand-umber at
 * low opacity so white cards stay crisp while the canvas feels like a boutique
 * travel atlas.
 */
export const TopoBackdrop: React.FC = React.memo(() => {
  return (
    <View style={styles.wrap} pointerEvents="none">
      <Svg
        width="100%"
        height="100%"
        viewBox="0 0 430 860"
        preserveAspectRatio="xMidYMid slice"
      >
        {/* Cluster 1: Upper-right alpine elevation contours */}
        <G fill="none" stroke="#8C735B" strokeLinecap="round" strokeLinejoin="round">
          <Path
            d="M 218 -32 C 212 38, 246 92, 294 128 C 344 166, 402 182, 466 170"
            strokeWidth={1.05}
            strokeOpacity={0.11}
          />
          <Path
            d="M 250 -28 C 248 28, 276 74, 318 104 C 362 135, 412 146, 464 136"
            strokeWidth={0.95}
            strokeOpacity={0.08}
          />
          <Path
            d="M 284 -24 C 284 20, 308 58, 344 82 C 380 105, 422 112, 462 102"
            strokeWidth={0.95}
            strokeOpacity={0.10}
          />
          <Path
            d="M 320 -18 C 322 14, 342 44, 372 60 C 402 76, 434 78, 460 70"
            strokeWidth={0.9}
            strokeOpacity={0.075}
          />
          <Path
            d="M 358 -12 C 362 10, 378 28, 402 38 C 424 46, 444 46, 458 40"
            strokeWidth={0.85}
            strokeOpacity={0.09}
          />
        </G>

        {/* Cluster 2: Mid-left sweeping valley & ridge contours */}
        <G fill="none" stroke="#8C735B" strokeLinecap="round" strokeLinejoin="round">
          <Path
            d="M -38 228 C 36 220, 94 252, 132 298 C 168 342, 186 410, 152 468 C 120 524, 52 546, -34 554"
            strokeWidth={1.05}
            strokeOpacity={0.105}
          />
          <Path
            d="M -36 264 C 24 258, 74 284, 104 324 C 134 364, 146 416, 118 460 C 90 504, 36 520, -34 526"
            strokeWidth={0.95}
            strokeOpacity={0.075}
          />
          <Path
            d="M -34 300 C 14 296, 54 318, 76 350 C 98 382, 106 420, 84 452 C 62 482, 20 494, -32 496"
            strokeWidth={0.95}
            strokeOpacity={0.095}
          />
          <Path
            d="M -30 338 C 6 336, 36 354, 50 378 C 64 402, 66 426, 48 446 C 32 464, 4 468, -28 466"
            strokeWidth={0.85}
            strokeOpacity={0.075}
          />
          <Path
            d="M -24 374 C -2 376, 16 388, 22 404 C 28 420, 22 434, 8 440 C -4 446, -16 444, -24 440"
            strokeWidth={0.85}
            strokeOpacity={0.09}
          />
        </G>

        {/* Cluster 3: Faint central saddle contour connecting the ridges */}
        <G fill="none" stroke="#8C735B" strokeLinecap="round" strokeLinejoin="round">
          <Path
            d="M 122 142 C 184 188, 248 222, 314 274 C 370 318, 412 362, 464 388"
            strokeWidth={0.9}
            strokeOpacity={0.065}
          />
          <Path
            d="M 88 180 C 154 218, 224 256, 286 312 C 344 364, 398 408, 462 432"
            strokeWidth={0.9}
            strokeOpacity={0.055}
          />
        </G>

        {/* Cluster 4: Lower-right coastal headland contours */}
        <G fill="none" stroke="#8C735B" strokeLinecap="round" strokeLinejoin="round">
          <Path
            d="M 152 890 C 166 802, 206 726, 268 674 C 326 626, 396 604, 468 614"
            strokeWidth={1.05}
            strokeOpacity={0.11}
          />
          <Path
            d="M 192 890 C 204 816, 238 752, 290 708 C 342 664, 402 646, 466 654"
            strokeWidth={0.95}
            strokeOpacity={0.08}
          />
          <Path
            d="M 234 890 C 244 830, 272 778, 316 742 C 360 706, 410 690, 464 696"
            strokeWidth={0.95}
            strokeOpacity={0.10}
          />
          <Path
            d="M 278 888 C 288 842, 310 802, 346 774 C 382 746, 422 736, 462 740"
            strokeWidth={0.9}
            strokeOpacity={0.075}
          />
          <Path
            d="M 326 886 C 336 854, 354 826, 380 806 C 406 786, 434 780, 460 784"
            strokeWidth={0.85}
            strokeOpacity={0.09}
          />
        </G>

        {/* Cluster 5: Subtle lower-left corner contour */}
        <G fill="none" stroke="#8C735B" strokeLinecap="round" strokeLinejoin="round">
          <Path
            d="M -32 694 C 22 698, 68 726, 94 768 C 116 804, 120 848, 108 892"
            strokeWidth={0.95}
            strokeOpacity={0.08}
          />
          <Path
            d="M -30 734 C 12 738, 46 760, 64 794 C 78 822, 80 856, 70 890"
            strokeWidth={0.9}
            strokeOpacity={0.065}
          />
          <Path
            d="M -26 776 C 4 780, 26 798, 36 824 C 44 846, 42 868, 34 888"
            strokeWidth={0.85}
            strokeOpacity={0.08}
          />
        </G>
      </Svg>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
  },
});
