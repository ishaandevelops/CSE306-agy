// Use same-origin API on localhost, 127.0.0.1, 0.0.0.0, or private LAN preview ports,
// and point to the Render backend when deployed on Vercel or custom domains.
(function () {
  var h = window.location.hostname || "";
  var isLocal =
    h === "localhost" ||
    h === "127.0.0.1" ||
    h === "0.0.0.0" ||
    h === "[::1]" ||
    /^192\.168\./.test(h) ||
    /^10\./.test(h) ||
    window.location.port === "3060";
  window.NETLAB_API_BASE = isLocal ? "" : "https://cse306-agy.onrender.com";
})();
