/**
 * The runtime of Spine is not free software and is not here.  The editor's classes for it are built
 * on these names, so that everything else works; Spine files themselves cannot be used.
 */
var spine = new Proxy(
  {
    SpineGameObject: class extends Phaser.GameObjects.GameObject {},
    SpinePlugin: class extends Phaser.Plugins.ScenePlugin {},
    Skin: class {},
    Skeleton: class {},
    SkeletonData: class {},
    AnimationState: class {},
    MixBlend: {},
    Physics: {},
  },
  { get: (t, k) => t[k] ?? class {} },
);
