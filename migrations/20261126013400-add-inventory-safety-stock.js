'use strict'
module.exports={
 async up(q,S){
  // NULL 表示未設定，不等於零；既有教材不產生假造警戒門檻。
  await q.addColumn('CourseInventories','safetyStock',{type:S.INTEGER.UNSIGNED,allowNull:true,defaultValue:null})
 },
 async down(){throw Error('Safety stock settings must be preserved.')}
}
