const { readPositiveId } = require('./formNumbers')

// Only return to the known HR queue and its bounded page; never accept a URL.
function requestPage(value) {
  const page = readPositiveId(value)
  return page <= 100000 ? page : null
}
function requestReturn(kind, value) {
  const page = requestPage(value)
  if (!page || !['leave', 'correction'].includes(kind)) return null
  return `/admin/hr/requests?kind=${kind}&page=${page}`
}
module.exports = { requestPage, requestReturn }
