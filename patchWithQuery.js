/*
 permet d'augmenter un store ayant une méthode "patch" simple avec une
 méthode qui permet de générer un patch à partir d'une query (sous forme d'un array)
 la convention est qu'un opérateur peut retourner soit un patch directement, soit une réponse {res, err, patch}
 et cela soit de façon synchrone ou asynchrone. En asynchrone, le promise doit renvoyer une réponse comme en synchrone mais peut aussi rejeter une erreur, dans ce cas, elle est traitée comme un resolve({err})
 En synchrone
*/
const log = require("./log").sub("patch")

// résumé de la réponse d'une commande pour le log : un fichier généré (Buffer, base64…) ne doit pas y être recopié
// (sérialisé en json, un Buffer devient un tableau de nombres : ~3,5 caractères par octet)
const MAX_STRING_LOG = 1000
const MAX_DEPTH_LOG = 5
const summarizeRes = (value, depth) => {
  depth = depth || 0
  if (value === null || typeof value !== "object") {
    if (typeof value === "string" && value.length > MAX_STRING_LOG) {
      return value.slice(0, 100) + `… <tronqué : ${value.length} caractères>`
    }
    return value
  }
  if (value instanceof ArrayBuffer) {
    return `<ArrayBuffer ${value.byteLength} octets>`
  }
  if (ArrayBuffer.isView(value)) {
    // Buffer, Uint8Array…
    const type = (value.constructor && value.constructor.name) || "binaire"
    return `<${type} ${value.byteLength} octets>`
  }
  if (value instanceof Error) return value
  if (depth >= MAX_DEPTH_LOG) return "<…>"
  if (Array.isArray(value)) {
    return value.map((v) => summarizeRes(v, depth + 1))
  }
  const ret = {}
  Object.keys(value).forEach((k) => {
    ret[k] = summarizeRes(value[k], depth + 1)
  })
  return ret
}

module.exports = (store) => {
  const handleRet = (p, arg, metadata) => {
    if (!p) {
      log.info("command without response", {
        cmd: arg,
        err: "noResponse",
        metadata,
      })
      return
    }
    if (p.err) {
      // allow operator to return explicit error instead of a patch
      log.info("command refused", {
        cmd: arg,
        err: p.err,
        metadata,
      })
      return p
    } else if (p.res !== undefined) {
      // allow operator to return explicit result to client while patching
      log.debug("command accepted", {
        cmd: arg,
        res: summarizeRes(p.res),
        patch: p.patch,
        metadata,
      })
      if (p.patch && Object.keys(p.patch).length) {
        store.patch(p.patch, metadata)
      }
      return { res: p.res } // on ne retourne pas le patch qui est plutôt de l'implémentation interne (et peut être un peu lourd parfois)
    } else {
      // per default, we return the patch
      //TODO: faut-il vraiment attendre le retour du promise (qui correspond à l'écriture dans le cas d'un persistableStore) ?
      if (p && Object.keys(p).length) {
        log.debug("patch accepted", {
          patch: p,
          metadata,
        })
        return store.patch(p, metadata)
      } else {
        log.warn("empty patch")
      }
    }
  }

  const patch = (arg, metadata) => {
    const ret = Array.isArray(arg) ? store.query(arg) : arg
    // on ne retourne un promise que si la création du patch est asynchrone car sinon ça casse la synchro mobile.... pas terrible !!!
    // on ne catche pas les queries synchrone car kobs n'est pas prévu pour continuer si un opérateur plante... donc il faut redémarrer
    // mais on catche les opérateurs asynchrones car leurs résultats ne sont pas utilisés en réactif (ce sont plutôt des effets de bord ou des patchs décalés)
    return ret && ret.then
      ? ret
          .then((p) => handleRet(p, arg, metadata))
          .catch((err) => {
            log.warn("patching error", { arg, metadata }, err)
            return { err: err + "" }
          })
      : handleRet(ret, arg, metadata)
  }

  return {
    query: store.query,
    patch,
  }
}
