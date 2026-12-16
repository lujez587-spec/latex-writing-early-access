import { emit } from './pvuv.js'

// Independent from the offline TeX engine and PDF workers. This worker has
// no DOM access and its response policy allows only PVUV's collection path.
self.onmessage = ({data}) => {
  if (__PH_PVUV__ && self.location.origin===__PH_PVUV__.origin) emit(__PH_PVUV__,'writer',data)
}
