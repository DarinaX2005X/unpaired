// sql.js returns arrays by default. Match the subset of node:sqlite used by the app.
export function adapter(raw) {
  const prepare = statement => {
    const query = (values,one) => {
      const q = raw.prepare(statement), rows=[]
      try {
        q.bind(values)
        while (q.step()) {
          const row=q.getAsObject()
          if(one) return row
          rows.push(row)
        }
        return one ? undefined : rows
      } finally {q.free()}
    }
    return {
      all:(...a)=>query(a,false), get:(...a)=>query(a,true),
      run:(...a)=>{
        raw.run(statement,a)
        const changes=raw.getRowsModified()
        const lastInsertRowid=raw.exec('SELECT last_insert_rowid()')[0].values[0][0]
        return {changes,lastInsertRowid}
      }
    }
  }
  return {exec:query=>raw.exec(query), prepare}
}
