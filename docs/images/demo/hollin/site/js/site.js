document.addEventListener("DOMContentLoaded", function () {
  if (!window.ArkeMotion || !document.querySelector(".oven")) return;
  ArkeMotion.sequence([
    { target: ".oven .glow", keyframes: [{ transform: "scale(.7)", opacity: 0 }, { transform: "none", opacity: 1 }], at: 0, duration: 700, easing: ArkeMotion.ease.out },
    { target: ".oven .loaf", keyframes: [{ transform: "scaleY(.55)" }, { transform: "none" }], at: 250, duration: 900, easing: ArkeMotion.ease.spring },
    { target: ".oven .score", draw: true, at: 900, duration: 600 },
    { target: ".oven .steam", keyframes: [{ opacity: 0, transform: "translateY(10px)" }, { opacity: .75, transform: "none" }], at: 1300, duration: 700, easing: ArkeMotion.ease.out }
  ]);
});
