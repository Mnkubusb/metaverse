import * as THREE from 'three';

/**
 * Teaches three.js's soft shadow filter to widen a shadow's edge with its distance from what
 * casts it: crisp at a post's foot, soft under a tree's crown. Only for lights whose
 * shadow.radius is above 1 (it is then the penumbra's width in the map per unit of depth, times
 * 1000); others, such as the ceiling light in rooms, keep the standard filter.
 */
export function installSoftShadows() {
  const chunk = THREE.ShaderChunk as unknown as Record<string, string>;
  skipUnseenSpots(chunk);
  const src = chunk.shadowmap_pars_fragment!;
  if (src.includes('softEdge')) return;
  const start = src.indexOf('#elif defined( SHADOWMAP_TYPE_PCF_SOFT )'), end = src.indexOf('#elif defined( SHADOWMAP_TYPE_VSM )');
  if (start < 0 || end < 0) return; // another three.js version: its own filter stays
  const head = '#elif defined( SHADOWMAP_TYPE_PCF_SOFT )';
  const standard = src.slice(start + head.length, end);
  chunk.shadowmap_pars_fragment = `#define softEdge\n${src.slice(0, start)}${head}
		if ( shadowRadius > 1.0 ) {
			float turn = 6.2832 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
			float perDepth = shadowRadius * 0.001, reach = min( perDepth * 0.05, 0.02 ), sumZ = 0.0, found = 0.0;
			for ( int i = 0; i < 8; i ++ ) {
				float a = turn + float( i ) * 2.39996;
				float z = unpackRGBAToDepth( texture2D( shadowMap, shadowCoord.xy + vec2( cos( a ), sin( a ) ) * reach * float( i ) / 7.0 ) );
				if ( z < shadowCoord.z ) { sumZ += z; found += 1.0; }
			}
			if ( found > 0.0 ) { // (the first probe is the point itself, so thin things aren't missed)
				float wide = clamp( ( shadowCoord.z - sumZ / found ) * perDepth, 1.1 / shadowMapSize.x, reach );
				shadow = 0.0;
				for ( int i = 0; i < 18; i ++ ) {
					float a = turn + float( i ) * 2.39996;
					shadow += texture2DCompare( shadowMap, shadowCoord.xy + vec2( cos( a ), sin( a ) ) * wide * sqrt( ( float( i ) + 0.5 ) / 18.0 ), shadowCoord.z );
				}
				shadow /= 18.0;
			}
		} else {
${standard}
		}
		${src.slice(end)}`;
}

/** Spot lights (street lamps) are only worked out where they reach: by day, when they are off, nowhere. */
function skipUnseenSpots(chunk: Record<string, string>) {
  const src = chunk.lights_fragment_begin!, from = src.indexOf('NUM_SPOT_LIGHTS'), to = src.indexOf('NUM_DIR_LIGHTS');
  if (from < 0 || to < from) return; // another three.js version: it just costs a little more
  chunk.lights_fragment_begin = src.slice(0, from) + src.slice(from, to).replace(/(\n\s*)RE_Direct\( directLight/, '$1if ( directLight.visible ) RE_Direct( directLight') + src.slice(to);
}

/** The shadow.radius that gives `spread` tiles of softness per tile between caster and ground. */
export const softness = (spread: number, depthRange: number, mapWidth: number) => Math.max(1.01, (spread * depthRange * 1000) / mapWidth);
