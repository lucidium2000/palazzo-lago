import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { atFace, atMouth, lipsAt, FACE_NEAR, MOUTH_ZONE } from '../src/client/sipping';

describe('drinking without splashing your own face', () => {
  const eye = new THREE.Vector3(0, 1.65, 0);
  const lips = lipsAt(eye, new THREE.Quaternion());

  it('a glass at your mouth never pours (tipped or not)', () => {
    expect(atMouth(lips.clone().add(new THREE.Vector3(0, 0, -0.08)), eye, lips)).toBe(true);
    expect(atMouth(lips.clone().add(new THREE.Vector3(0.1, 0.05, -0.1)), eye, lips)).toBe(true);
  });

  it('held over your head or out at arm length, it still pours', () => {
    expect(atMouth(eye.clone().add(new THREE.Vector3(0, 0.12, 0)), eye, lips)).toBe(false);
    expect(atMouth(lips.clone().add(new THREE.Vector3(0, 0, -MOUTH_ZONE - 0.05)), eye, lips)).toBe(false);
  });

  it('the drink inside is hidden only when the glass is right at your face', () => {
    expect(atFace(eye.clone().add(new THREE.Vector3(0, -0.07, -0.08)), eye)).toBe(true);
    expect(atFace(eye.clone().add(new THREE.Vector3(0, -0.25, -0.35)), eye)).toBe(false);
    expect(FACE_NEAR).toBeLessThan(0.2);
  });
});
