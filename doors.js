// The one switch for selling, read by index.html, waitlist.html and checkout.html.
//
//   DOORS_OPEN   false: the home page shows everything but pricing, and its buttons go to the waitlist.
//                true:  pricing and checkout are live until DOORS_CLOSE.
//   DOORS_CLOSE  doors close at midnight Eastern going into jan 1, whatever DOORS_OPEN says.
//
// Previews without changing this file: ?doors=open, ?doors=closed
(function () {
  window.DOORS_OPEN = false;
  window.DOORS_CLOSE = new Date("2027-01-01T00:00:00-05:00").getTime();

  var preview = (location.search.match(/[?&]doors=(open|closed)\b/) || [])[1];
  window.DOORS_STATE =
    preview === "closed" || Date.now() >= window.DOORS_CLOSE ? "closed"
    : preview === "open" || window.DOORS_OPEN ? "open"
    : "preopen";
  if (window.DOORS_STATE === "closed") document.documentElement.classList.add("doors-closed");
  if (window.DOORS_STATE === "preopen") document.documentElement.classList.add("doors-preopen");
})();
