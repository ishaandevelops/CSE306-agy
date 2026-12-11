// Automatically use same-origin API when previewing on localhost,
// and point to the Render backend when deployed on Vercel.
window.NETLAB_API_BASE =
  window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
    ? ""
    : "https://cse306-agy.onrender.com";
