function submitTransfers(payload) {
  const docs=payload.docs;
  const stamp=Process("scripts.hv3.utils.time.testCurrentTimeInTimezone");
  new Query("default").Run({sql:{
    stmt:"INSERT INTO legacy_transfer(doc,dest,actor,device,reason,stamp) SELECT value,?,?,?,?,? FROM json_each(?)",
    args:[Number(payload.dest),Number(payload.actor)||null,payload.device||null,payload.reason||"",stamp,JSON.stringify(docs)]}});
  return true;
}
